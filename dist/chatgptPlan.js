"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChatGPTPlan = void 0;
exports.configureChatGPTPlan = configureChatGPTPlan;
exports.getChatGPTPlan = getChatGPTPlan;
/** Private account registrations, shared by the addon UI and its local request transport. */
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:timers/promises");
const modelStore_1 = require("./modelStore");
const chatgptOAuth_1 = require("./chatgptOAuth");
class ChatGPTPlan {
    constructor(directory, codec, fetcher = chatgptOAuth_1.fetchChatGPT, now = Date.now) {
        this.directory = directory;
        this.codec = codec;
        this.fetcher = fetcher;
        this.now = now;
        this.signOutListeners = new Map();
        this.signingOut = new Set();
        this.catalogs = new Map();
        this.filename = path.join(directory, 'chatgpt_accounts.json');
    }
    read() {
        try {
            const file = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
            if (file.version !== 1 || !/^urn:uuid:[\da-f-]{36}$/.test(file.hostId) || !Array.isArray(file.accounts))
                throw new Error();
            return file;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return { version: 1, hostId: `urn:uuid:${(0, node_crypto_1.randomUUID)()}`, accounts: [] };
            throw new chatgptOAuth_1.ChatGPTError('ChatGPT account storage is unreadable. Restore its local backup before continuing.', 503);
        }
    }
    /** One exclusive owner across UI/service processes; never steal an existing refresh lock. */
    async locked(action, signal) {
        fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
        const lockfile = `${this.filename}.lock`;
        const deadline = Date.now() + 20000;
        let fd;
        for (;;) {
            signal?.throwIfAborted();
            try {
                fd = fs.openSync(lockfile, 'wx', 0o600);
                break;
            }
            catch (error) {
                if (error.code !== 'EEXIST')
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT account storage is not writable.', 503);
                if (Date.now() >= deadline)
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT account storage is busy. Retry; if a process stopped, close the addon and recover its account lock.', 503);
                await (0, promises_1.setTimeout)(50, undefined, { signal });
            }
        }
        try {
            fs.writeFileSync(fd, String(process.pid));
            return await action();
        }
        finally {
            fs.closeSync(fd);
            fs.unlinkSync(lockfile);
        }
    }
    decode(account) {
        if (!account.encryptedTokens)
            throw new chatgptOAuth_1.ChatGPTError('Reconnect this ChatGPT account to use its plan.');
        try {
            return {
                clientId: account.clientId,
                subject: account.subject,
                email: account.email,
                tokens: JSON.parse((0, modelStore_1.decodeSecret)(account.encryptedTokens, this.codec)),
            };
        }
        catch {
            throw new chatgptOAuth_1.ChatGPTError('ChatGPT credentials cannot be read on this machine. Reconnect this account.');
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
    async acknowledgeWelcome(id) {
        await this.locked(async () => {
            const file = this.read();
            const account = file.accounts.find((a) => a.id === id);
            if (!account)
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT account not found.');
            account.welcomed = true;
            (0, modelStore_1.writeJsonAtomic)(this.filename, file);
        });
    }
    cancelLogin() {
        this.loginController?.abort();
        return { success: true };
    }
    async pauseUsage(id) {
        await this.locked(async () => {
            const file = this.read();
            const account = file.accounts.find((item) => item.id === id);
            if (account) {
                account.usageBlocked = true;
                (0, modelStore_1.writeJsonAtomic)(this.filename, file);
            }
        });
    }
    async resumeUsage(id) {
        await this.locked(async () => {
            const file = this.read();
            const account = file.accounts.find((item) => item.id === id);
            if (!account)
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT account not found.');
            account.usageBlocked = false;
            (0, modelStore_1.writeJsonAtomic)(this.filename, file);
        });
        return { success: true };
    }
    onSignOut(id, cancel) {
        const listeners = this.signOutListeners.get(id) || new Set();
        listeners.add(cancel);
        this.signOutListeners.set(id, listeners);
        return () => {
            listeners.delete(cancel);
            if (!listeners.size)
                this.signOutListeners.delete(id);
        };
    }
    async login(options, openBrowser) {
        if (this.loginController)
            throw new chatgptOAuth_1.ChatGPTError('A ChatGPT sign-in is already in progress.', 409);
        const controller = new AbortController();
        this.loginController = controller;
        try {
            const initial = await this.locked(async () => {
                const file = this.read();
                (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                const account = options.accountId ? file.accounts.find((a) => a.id === options.accountId) : undefined;
                if (options.accountId && !account)
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT account not found.');
                let tokens;
                if (account?.encryptedTokens) {
                    try {
                        tokens = this.decode(account).tokens;
                    }
                    catch {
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
            const registration = await (0, chatgptOAuth_1.loginChatGPT)({
                hostId: initial.hostId,
                registration: initial.registration,
                enablePlan: options.enablePlan,
                signal: controller.signal,
            }, openBrowser, this.fetcher, this.now);
            return await this.locked(async () => {
                controller.signal.throwIfAborted();
                const file = this.read();
                const existing = initial.account
                    ? file.accounts.find((a) => a.id === initial.account.id)
                    : file.accounts.find((a) => a.clientId === registration.clientId && a.subject === registration.subject);
                if (initial.account &&
                    (!existing ||
                        existing.clientId !== registration.clientId ||
                        existing.subject !== registration.subject ||
                        existing.encryptedTokens !== initial.account.encryptedTokens))
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT account changed during sign-in. Try again.');
                const label = (options.label ||
                    existing?.label ||
                    registration.email ||
                    `ChatGPT account ${file.accounts.length + 1}`)
                    .trim()
                    .slice(0, 160);
                const account = {
                    ...existing,
                    id: existing?.id || (0, node_crypto_1.randomUUID)(),
                    clientId: registration.clientId,
                    subject: registration.subject,
                    email: registration.email,
                    label,
                    identityPending: false,
                    encryptedTokens: this.codec.encryptString(JSON.stringify(registration.tokens)),
                    planUsage: registration.tokens.scopes.includes(chatgptOAuth_1.CHATGPT_PLAN_SCOPE),
                };
                this.catalogs.delete(account.id);
                if (existing)
                    file.accounts[file.accounts.indexOf(existing)] = account;
                else
                    file.accounts.push(account);
                (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                return {
                    success: true,
                    accountId: account.id,
                    planUsage: account.planUsage,
                    needsWelcome: account.planUsage && !account.welcomed,
                };
            }, controller.signal);
        }
        finally {
            if (this.loginController === controller)
                this.loginController = undefined;
        }
    }
    async token(id, signal) {
        if (this.signingOut.has(id))
            throw new chatgptOAuth_1.ChatGPTError('This ChatGPT account is signing out.');
        return this.locked(async () => {
            const file = this.read();
            const account = file.accounts.find((a) => a.id === id);
            if (!account)
                throw new chatgptOAuth_1.ChatGPTError('Select a saved ChatGPT account in addon settings.');
            if (account.usageBlocked)
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT plan usage is paused. Review Manage usage and choose Retry ChatGPT plan in addon settings.', 429, 'subscription_sharing_usage_limit_exceeded');
            const registration = this.decode(account);
            const old = registration.tokens;
            if (!old.scopes.includes(chatgptOAuth_1.CHATGPT_PLAN_SCOPE))
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT plan use was not authorized. Enable it in addon settings.', 403, 'chatgpt_plan_not_authorized');
            if (account.identityPending && old.expiresAt > this.now() + 60000) {
                const identity = await (0, chatgptOAuth_1.validateChatGPTIdentity)(old, account.clientId, undefined, this.fetcher, this.now()).catch((error) => {
                    // Renew rejected pending credentials once; never return their unverified access token.
                    if (!(error instanceof chatgptOAuth_1.ChatGPTError) || error.status !== 401)
                        throw error;
                    return undefined;
                });
                if (identity) {
                    if (identity.subject !== account.subject)
                        throw new chatgptOAuth_1.ChatGPTError('ChatGPT identity changed. Reconnect the selected account.');
                    account.identityPending = false;
                    account.planUsage = true;
                    (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                }
            }
            if (!account.identityPending && old.expiresAt > this.now() + 60000)
                return old.accessToken;
            if (old.earliestRefreshAt && old.earliestRefreshAt > this.now()) {
                if (!account.identityPending && old.expiresAt > this.now() + 5000)
                    return old.accessToken;
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT token renewal is not available yet. Retry later.', 503);
            }
            let body;
            try {
                body = await (0, chatgptOAuth_1.chatgptJSON)(`${chatgptOAuth_1.CHATGPT_ISSUER}/api/accounts/oauth/token`, {
                    method: 'POST',
                    signal,
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        grant_type: 'refresh_token',
                        client_id: account.clientId,
                        refresh_token: old.refreshToken,
                        resource: chatgptOAuth_1.CHATGPT_RESOURCE,
                    }),
                }, this.fetcher);
            }
            catch (error) {
                if (error instanceof chatgptOAuth_1.ChatGPTError && error.code === 'chatgpt_refresh_revoked') {
                    delete account.encryptedTokens;
                    account.planUsage = false;
                    (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                }
                throw error;
            }
            // Rotation must be committed even when identity/grant validation subsequently fails.
            const tokens = (0, chatgptOAuth_1.parseChatGPTTokens)(body, this.now(), old);
            account.encryptedTokens = this.codec.encryptString(JSON.stringify(tokens));
            account.identityPending = !!body.id_token || !!account.identityPending;
            account.planUsage = !account.identityPending && tokens.scopes.includes(chatgptOAuth_1.CHATGPT_PLAN_SCOPE);
            (0, modelStore_1.writeJsonAtomic)(this.filename, file);
            if (account.identityPending) {
                const identity = await (0, chatgptOAuth_1.validateChatGPTIdentity)(tokens, account.clientId, undefined, this.fetcher, this.now());
                if (identity.subject !== account.subject) {
                    delete account.encryptedTokens;
                    account.planUsage = false;
                    (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT identity changed. Reconnect the selected account.');
                }
                account.identityPending = false;
                account.planUsage = tokens.scopes.includes(chatgptOAuth_1.CHATGPT_PLAN_SCOPE);
                (0, modelStore_1.writeJsonAtomic)(this.filename, file);
            }
            if (!account.planUsage)
                throw new chatgptOAuth_1.ChatGPTError('ChatGPT plan use is not authorized.', 403);
            signal?.throwIfAborted();
            return tokens.accessToken;
        }, signal);
    }
    async disconnect(id) {
        this.catalogs.delete(id);
        this.signingOut.add(id);
        for (const cancel of this.signOutListeners.get(id) || [])
            cancel();
        try {
            return await this.locked(async () => {
                const file = this.read();
                const account = file.accounts.find((a) => a.id === id);
                if (!account)
                    throw new chatgptOAuth_1.ChatGPTError('ChatGPT account not found.');
                let revoked = !account.encryptedTokens;
                try {
                    const registration = this.decode(account);
                    const discovery = await (0, chatgptOAuth_1.chatgptJSON)(`${chatgptOAuth_1.CHATGPT_ISSUER}/.well-known/openid-configuration`, {}, this.fetcher);
                    if (discovery.revocation_endpoint !== `${chatgptOAuth_1.CHATGPT_ISSUER}/api/accounts/oauth/revoke`)
                        throw new Error();
                    for (let attempt = 0; attempt < 3; attempt++) {
                        let retry = false;
                        try {
                            const response = await this.fetcher(discovery.revocation_endpoint, {
                                method: 'POST',
                                redirect: 'error',
                                signal: AbortSignal.timeout(4000),
                                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                                body: new URLSearchParams({
                                    token: registration.tokens.refreshToken,
                                    token_type_hint: 'refresh_token',
                                    client_id: account.clientId,
                                }),
                            });
                            revoked = response.status === 200;
                            retry = response.status >= 500;
                            await response.body?.cancel();
                        }
                        catch {
                            retry = true;
                        }
                        if (revoked || !retry || attempt === 2)
                            break;
                        await (0, promises_1.setTimeout)(200 * 2 ** attempt);
                    }
                }
                catch {
                    /* Local sign-out still clears tokens and explicitly reports unconfirmed revocation. */
                }
                delete account.encryptedTokens;
                account.planUsage = false;
                (0, modelStore_1.writeJsonAtomic)(this.filename, file);
                return {
                    success: true,
                    revoked,
                    message: revoked
                        ? 'Signed out of ChatGPT.'
                        : 'Signed out locally. Remote revocation was not confirmed; disconnect this app in ChatGPT settings.',
                };
            });
        }
        finally {
            this.signingOut.delete(id);
        }
    }
    async models(id, signal, refresh = false) {
        const token = await this.token(id, signal);
        const cached = this.catalogs.get(id);
        if (!refresh && cached && cached.expiresAt > this.now())
            return structuredClone(cached.models);
        const body = await (0, chatgptOAuth_1.chatgptJSON)(`${chatgptOAuth_1.CHATGPT_RESOURCE}/models`, { signal, headers: { Authorization: `Bearer ${token}` } }, this.fetcher);
        if (!Array.isArray(body.models))
            throw new chatgptOAuth_1.ChatGPTError('ChatGPT returned an unrecognized model catalog.', 502);
        const models = body.models
            .filter((m) => m &&
            m.visibility === 'list' &&
            typeof m.slug === 'string' &&
            m.slug.length <= 200 &&
            /^[\w.:-]+$/.test(m.slug))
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
            this.catalogs.set(id, { expiresAt: this.now() + 5 * 60000, models });
            while (this.catalogs.size > 20)
                this.catalogs.delete(this.catalogs.keys().next().value);
        }
        return structuredClone(models);
    }
}
exports.ChatGPTPlan = ChatGPTPlan;
let activePlan;
function configureChatGPTPlan(directory, codec) {
    if (!activePlan || activePlan.directory !== directory)
        activePlan = new ChatGPTPlan(directory, codec);
    return activePlan;
}
function getChatGPTPlan() {
    if (!activePlan)
        throw new chatgptOAuth_1.ChatGPTError('Open addon settings to connect your ChatGPT account before using this model.');
    return activePlan;
}
//# sourceMappingURL=chatgptPlan.js.map