/** Private account registrations, shared by the addon UI and its local request transport. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { writeJsonAtomic, decodeSecret, type SecretCodec } from './modelStore';
import {
  CHATGPT_ISSUER,
  CHATGPT_PLAN_SCOPE,
  CHATGPT_RESOURCE,
  ChatGPTError,
  chatgptJSON,
  fetchChatGPT,
  loginChatGPT,
  parseChatGPTTokens,
  validateChatGPTIdentity,
  type ChatGPTRegistration,
  type Fetcher,
} from './chatgptOAuth';

interface Registration extends Omit<ChatGPTRegistration, 'tokens'> {
  usageBlocked?: boolean;
  identityPending?: boolean;
  id: string;
  label: string;
  encryptedTokens?: string;
  planUsage: boolean;
  welcomed?: boolean;
}
interface AccountFile {
  version: 1;
  hostId: string;
  accounts: Registration[];
}
export interface ChatGPTModel {
  id: string;
  displayName: string;
  contextWindow?: number;
  supportsVision?: boolean;
}

export class ChatGPTPlan {
  readonly filename: string;
  private loginController?: AbortController;
  private signOutListeners = new Map<string, Set<() => void>>();
  private signingOut = new Set<string>();
  private catalogs = new Map<string, { expiresAt: number; models: ChatGPTModel[] }>();
  constructor(
    readonly directory: string,
    private codec: SecretCodec,
    private fetcher: Fetcher = fetchChatGPT,
    private now: () => number = Date.now,
  ) {
    this.filename = path.join(directory, 'chatgpt_accounts.json');
  }
  private read(): AccountFile {
    try {
      const file = JSON.parse(fs.readFileSync(this.filename, 'utf8')) as AccountFile;
      if (file.version !== 1 || !/^urn:uuid:[\da-f-]{36}$/.test(file.hostId) || !Array.isArray(file.accounts))
        throw new Error();
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { version: 1, hostId: `urn:uuid:${randomUUID()}`, accounts: [] };
      throw new ChatGPTError('ChatGPT account storage is unreadable. Restore its local backup before continuing.', 503);
    }
  }
  /** One exclusive owner across UI/service processes; never steal an existing refresh lock. */
  private async locked<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const lockfile = `${this.filename}.lock`;
    const deadline = Date.now() + 20_000;
    let fd: number;
    for (;;) {
      signal?.throwIfAborted();
      try {
        fd = fs.openSync(lockfile, 'wx', 0o600);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
          throw new ChatGPTError('ChatGPT account storage is not writable.', 503);
        if (Date.now() >= deadline)
          throw new ChatGPTError(
            'ChatGPT account storage is busy. Retry; if a process stopped, close the addon and recover its account lock.',
            503,
          );
        await delay(50, undefined, { signal });
      }
    }
    try {
      fs.writeFileSync(fd, String(process.pid));
      return await action();
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lockfile);
    }
  }
  private decode(account: Registration): ChatGPTRegistration {
    if (!account.encryptedTokens) throw new ChatGPTError('Reconnect this ChatGPT account to use its plan.');
    try {
      return {
        clientId: account.clientId,
        subject: account.subject,
        email: account.email,
        tokens: JSON.parse(decodeSecret(account.encryptedTokens, this.codec)),
      };
    } catch {
      throw new ChatGPTError('ChatGPT credentials cannot be read on this machine. Reconnect this account.');
    }
  }
  list() {
    return this.read().accounts.map(({ id, label, email, planUsage, encryptedTokens, welcomed, usageBlocked }) => ({
      id,
      label,
      email,
      planUsage,
      connected: !!encryptedTokens,
      needsWelcome: planUsage && !welcomed,
      usageBlocked: !!usageBlocked,
    }));
  }
  async acknowledgeWelcome(id: string) {
    await this.locked(async () => {
      const file = this.read();
      const account = file.accounts.find((a) => a.id === id);
      if (!account) throw new ChatGPTError('ChatGPT account not found.');
      account.welcomed = true;
      writeJsonAtomic(this.filename, file);
    });
  }
  cancelLogin() {
    this.loginController?.abort();
    return { success: true };
  }
  async pauseUsage(id: string) {
    await this.locked(async () => {
      const file = this.read();
      const account = file.accounts.find((item) => item.id === id);
      if (account) {
        account.usageBlocked = true;
        writeJsonAtomic(this.filename, file);
      }
    });
  }
  async resumeUsage(id: string) {
    await this.locked(async () => {
      const file = this.read();
      const account = file.accounts.find((item) => item.id === id);
      if (!account) throw new ChatGPTError('ChatGPT account not found.');
      account.usageBlocked = false;
      writeJsonAtomic(this.filename, file);
    });
    return { success: true };
  }
  onSignOut(id: string, cancel: () => void): () => void {
    const listeners = this.signOutListeners.get(id) || new Set<() => void>();
    listeners.add(cancel);
    this.signOutListeners.set(id, listeners);
    return () => {
      listeners.delete(cancel);
      if (!listeners.size) this.signOutListeners.delete(id);
    };
  }
  async login(
    options: { accountId?: string; label?: string; enablePlan?: boolean },
    openBrowser: (url: string) => Promise<unknown>,
  ) {
    if (this.loginController) throw new ChatGPTError('A ChatGPT sign-in is already in progress.', 409);
    const controller = new AbortController();
    this.loginController = controller;
    try {
      const initial = await this.locked(async () => {
        const file = this.read();
        writeJsonAtomic(this.filename, file);
        const account = options.accountId ? file.accounts.find((a) => a.id === options.accountId) : undefined;
        if (options.accountId && !account) throw new ChatGPTError('ChatGPT account not found.');
        let tokens: ChatGPTRegistration['tokens'];
        if (account?.encryptedTokens) {
          try {
            tokens = this.decode(account).tokens;
          } catch {
            // The hint is optional. Reauthorization must also repair unreadable credentials.
          }
        }
        return {
          hostId: file.hostId,
          account,
          registration: account
            ? {
                clientId: account.clientId,
                subject: account.subject,
                email: account.email,
                ...(tokens ? { tokens } : {}),
              }
            : undefined,
        };
      }, controller.signal);
      const registration = await loginChatGPT(
        {
          hostId: initial.hostId,
          registration: initial.registration,
          enablePlan: options.enablePlan,
          signal: controller.signal,
        },
        openBrowser,
        this.fetcher,
        this.now,
      );
      return await this.locked(async () => {
        controller.signal.throwIfAborted();
        const file = this.read();
        const existing = initial.account
          ? file.accounts.find((a) => a.id === initial.account.id)
          : file.accounts.find((a) => a.clientId === registration.clientId && a.subject === registration.subject);
        if (
          initial.account &&
          (!existing ||
            existing.clientId !== registration.clientId ||
            existing.subject !== registration.subject ||
            existing.encryptedTokens !== initial.account.encryptedTokens)
        )
          throw new ChatGPTError('ChatGPT account changed during sign-in. Try again.');
        const label = (
          options.label ||
          existing?.label ||
          registration.email ||
          `ChatGPT account ${file.accounts.length + 1}`
        )
          .trim()
          .slice(0, 160);
        const account: Registration = {
          ...existing,
          id: existing?.id || randomUUID(),
          clientId: registration.clientId,
          subject: registration.subject,
          email: registration.email,
          label,
          identityPending: false,
          encryptedTokens: this.codec.encryptString(JSON.stringify(registration.tokens)),
          planUsage: registration.tokens!.scopes.includes(CHATGPT_PLAN_SCOPE),
        };
        this.catalogs.delete(account.id);
        if (existing) file.accounts[file.accounts.indexOf(existing)] = account;
        else file.accounts.push(account);
        writeJsonAtomic(this.filename, file);
        return {
          success: true,
          accountId: account.id,
          planUsage: account.planUsage,
          needsWelcome: account.planUsage && !account.welcomed,
        };
      }, controller.signal);
    } finally {
      if (this.loginController === controller) this.loginController = undefined;
    }
  }
  async token(id: string, signal?: AbortSignal): Promise<string> {
    if (this.signingOut.has(id)) throw new ChatGPTError('This ChatGPT account is signing out.');
    return this.locked(async () => {
      const file = this.read();
      const account = file.accounts.find((a) => a.id === id);
      if (!account) throw new ChatGPTError('Select a saved ChatGPT account in addon settings.');
      if (account.usageBlocked)
        throw new ChatGPTError(
          'ChatGPT plan usage is paused. Review Manage usage and choose Retry ChatGPT plan in addon settings.',
          429,
          'subscription_sharing_usage_limit_exceeded',
        );
      const registration = this.decode(account);
      const old = registration.tokens!;
      if (!old.scopes.includes(CHATGPT_PLAN_SCOPE))
        throw new ChatGPTError(
          'ChatGPT plan use was not authorized. Enable it in addon settings.',
          403,
          'chatgpt_plan_not_authorized',
        );
      if (account.identityPending && old.expiresAt > this.now() + 60_000) {
        const identity = await validateChatGPTIdentity(
          old,
          account.clientId,
          undefined,
          this.fetcher,
          this.now(),
        ).catch((error: unknown) => {
          // Renew rejected pending credentials once; never return their unverified access token.
          if (!(error instanceof ChatGPTError) || error.status !== 401) throw error;
          return undefined;
        });
        if (identity) {
          if (identity.subject !== account.subject)
            throw new ChatGPTError('ChatGPT identity changed. Reconnect the selected account.');
          account.identityPending = false;
          account.planUsage = true;
          writeJsonAtomic(this.filename, file);
        }
      }
      if (!account.identityPending && old.expiresAt > this.now() + 60_000) return old.accessToken;
      if (old.earliestRefreshAt && old.earliestRefreshAt > this.now()) {
        if (!account.identityPending && old.expiresAt > this.now() + 5000) return old.accessToken;
        throw new ChatGPTError('ChatGPT token renewal is not available yet. Retry later.', 503);
      }
      let body: Record<string, unknown>;
      try {
        body = await chatgptJSON(
          `${CHATGPT_ISSUER}/api/accounts/oauth/token`,
          {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              client_id: account.clientId,
              refresh_token: old.refreshToken,
              resource: CHATGPT_RESOURCE,
            }),
          },
          this.fetcher,
        );
      } catch (error) {
        if (error instanceof ChatGPTError && error.code === 'chatgpt_refresh_revoked') {
          delete account.encryptedTokens;
          account.planUsage = false;
          writeJsonAtomic(this.filename, file);
        }
        throw error;
      }
      // Rotation must be committed even when identity/grant validation subsequently fails.
      const tokens = parseChatGPTTokens(body, this.now(), old);
      account.encryptedTokens = this.codec.encryptString(JSON.stringify(tokens));
      account.identityPending = !!body.id_token || !!account.identityPending;
      account.planUsage = !account.identityPending && tokens.scopes.includes(CHATGPT_PLAN_SCOPE);
      writeJsonAtomic(this.filename, file);
      if (account.identityPending) {
        const identity = await validateChatGPTIdentity(tokens, account.clientId, undefined, this.fetcher, this.now());
        if (identity.subject !== account.subject) {
          delete account.encryptedTokens;
          account.planUsage = false;
          writeJsonAtomic(this.filename, file);
          throw new ChatGPTError('ChatGPT identity changed. Reconnect the selected account.');
        }
        account.identityPending = false;
        account.planUsage = tokens.scopes.includes(CHATGPT_PLAN_SCOPE);
        writeJsonAtomic(this.filename, file);
      }
      if (!account.planUsage) throw new ChatGPTError('ChatGPT plan use is not authorized.', 403);
      signal?.throwIfAborted();
      return tokens.accessToken;
    }, signal);
  }
  async disconnect(id: string) {
    this.catalogs.delete(id);
    this.signingOut.add(id);
    for (const cancel of this.signOutListeners.get(id) || []) cancel();
    try {
      return await this.locked(async () => {
        const file = this.read();
        const account = file.accounts.find((a) => a.id === id);
        if (!account) throw new ChatGPTError('ChatGPT account not found.');
        let revoked = !account.encryptedTokens;
        try {
          const registration = this.decode(account);
          const discovery = await chatgptJSON(`${CHATGPT_ISSUER}/.well-known/openid-configuration`, {}, this.fetcher);
          if (discovery.revocation_endpoint !== `${CHATGPT_ISSUER}/api/accounts/oauth/revoke`) throw new Error();
          for (let attempt = 0; attempt < 3; attempt++) {
            let retry = false;
            try {
              const response = await this.fetcher(discovery.revocation_endpoint, {
                method: 'POST',
                redirect: 'error',
                signal: AbortSignal.timeout(4000),
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                  token: registration.tokens!.refreshToken,
                  token_type_hint: 'refresh_token',
                  client_id: account.clientId,
                }),
              });
              revoked = response.status === 200;
              retry = response.status >= 500;
              await response.body?.cancel();
            } catch {
              retry = true;
            }
            if (revoked || !retry || attempt === 2) break;
            await delay(200 * 2 ** attempt);
          }
        } catch {
          /* Local sign-out still clears tokens and explicitly reports unconfirmed revocation. */
        }
        delete account.encryptedTokens;
        account.planUsage = false;
        writeJsonAtomic(this.filename, file);
        return {
          success: true,
          revoked,
          message: revoked
            ? 'Signed out of ChatGPT.'
            : 'Signed out locally. Remote revocation was not confirmed; disconnect this app in ChatGPT settings.',
        };
      });
    } finally {
      this.signingOut.delete(id);
    }
  }
  async models(id: string, signal?: AbortSignal, refresh = false): Promise<ChatGPTModel[]> {
    const token = await this.token(id, signal);
    const cached = this.catalogs.get(id);
    if (!refresh && cached && cached.expiresAt > this.now()) return structuredClone(cached.models);
    const body = await chatgptJSON(
      `${CHATGPT_RESOURCE}/models`,
      { signal, headers: { Authorization: `Bearer ${token}` } },
      this.fetcher,
    );
    if (!Array.isArray(body.models)) throw new ChatGPTError('ChatGPT returned an unrecognized model catalog.', 502);
    const models: ChatGPTModel[] = (body.models as Record<string, unknown>[])
      .filter(
        (m): m is Record<string, unknown> & { slug: string } =>
          m &&
          m.visibility === 'list' &&
          typeof m.slug === 'string' &&
          m.slug.length <= 200 &&
          /^[\w.:-]+$/.test(m.slug),
      )
      .map((m) => ({
        id: m.slug,
        displayName: typeof m.display_name === 'string' ? m.display_name : m.slug,
        ...(Number.isSafeInteger(m.context_window) && Number(m.context_window) > 0
          ? { contextWindow: Number(m.context_window) }
          : {}),
        supportsVision: Array.isArray(m.input_modalities) && m.input_modalities.includes('image'),
      }));
    // Adding already-listed choices must not perform another network request per model.
    if (!this.signingOut.has(id) && this.list().some((account) => account.id === id && account.connected)) {
      this.catalogs.set(id, { expiresAt: this.now() + 5 * 60_000, models });
      while (this.catalogs.size > 20) this.catalogs.delete(this.catalogs.keys().next().value!);
    }
    return structuredClone(models);
  }
}

let activePlan: ChatGPTPlan | undefined;
export function configureChatGPTPlan(directory: string, codec: SecretCodec): ChatGPTPlan {
  if (!activePlan || activePlan.directory !== directory) activePlan = new ChatGPTPlan(directory, codec);
  return activePlan;
}
export function getChatGPTPlan(): ChatGPTPlan {
  if (!activePlan)
    throw new ChatGPTError('Open addon settings to connect your ChatGPT account before using this model.');
  return activePlan;
}
