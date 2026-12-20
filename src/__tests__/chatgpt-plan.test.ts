import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ChatGPTPlan } from '../chatgptPlan';
import { parseChatGPTTokens, CHATGPT_PLAN_SCOPE } from '../chatgptOAuth';
import { now, clientId, accountId, codec, tokenBody, json, jwks, idToken } from './helpers/chatgpt-fixture';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function fixture(fetcher: typeof fetch, expired = true, scopes = [CHATGPT_PLAN_SCOPE]) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-plan-'));
  dirs.push(directory);
  const tokens = { ...parseChatGPTTokens(tokenBody(), now), expiresAt: expired ? now - 1 : now + 3600_000, scopes };
  const account = {
    id: accountId,
    clientId,
    subject: 'subject-one',
    label: 'Fixture account',
    planUsage: scopes.includes(CHATGPT_PLAN_SCOPE),
    encryptedTokens: codec.encryptString(JSON.stringify(tokens)),
  };
  const filename = path.join(directory, 'chatgpt_accounts.json');
  fs.writeFileSync(filename, JSON.stringify({ version: 1, hostId: `urn:uuid:${accountId}`, accounts: [account] }));
  const service = new ChatGPTPlan(directory, codec, fetcher, () => now);
  return { directory, filename, service, raw: () => JSON.parse(fs.readFileSync(filename, 'utf8')) };
}
describe('ChatGPT plan account storage', () => {
  it('keeps only listed account models in provider order', async () => {
    const fetcher = vi.fn(async () =>
      json({
        models: [
          { slug: 'gpt-fixture', display_name: 'Fixture', visibility: 'list' },
          { slug: 'hidden', visibility: 'hidden' },
          { slug: 'bad/slash', visibility: 'list' },
          { slug: 'gpt-other', visibility: 'list', context_window: 131072 },
        ],
      }),
    );
    const f = fixture(fetcher as typeof fetch, false);
    expect((await f.service.models(accountId)).map((model) => model.id)).toEqual(['gpt-fixture', 'gpt-other']);
  });

  it('reuses the account catalog when adding models, explicitly refreshes, and never serves it after sign-out', async () => {
    const fetcher = vi.fn(async () => json({ models: [{ slug: 'gpt-fixture', visibility: 'list' }] }));
    const f = fixture(fetcher as typeof fetch, false);
    const listed = await f.service.models(accountId);
    listed[0].id = 'modified-by-caller';
    expect((await f.service.models(accountId))[0].id).toBe('gpt-fixture');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await f.service.models(accountId, undefined, true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    // Simulate a sign-out in another process: cached metadata cannot bypass stored credentials.
    const file = f.raw();
    delete file.accounts[0].encryptedTokens;
    fs.writeFileSync(f.filename, JSON.stringify(file));
    await expect(f.service.models(accountId)).rejects.toThrow('Reconnect');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('never returns unverified pending access while token renewal is not available yet', async () => {
    const fetcher = vi.fn(async () => json(jwks));
    const f = fixture(fetcher as typeof fetch, false);
    const file = f.raw();
    const tokens = parseChatGPTTokens(tokenBody({ id_token: idToken({ exp: now / 1000 + 60 }) }), now);
    tokens.earliestRefreshAt = now + 300_000;
    file.accounts[0].encryptedTokens = codec.encryptString(JSON.stringify(tokens));
    file.accounts[0].identityPending = true;
    file.accounts[0].planUsage = false;
    fs.writeFileSync(f.filename, JSON.stringify(file));
    const service = new ChatGPTPlan(f.directory, codec, fetcher as typeof fetch, () => now + 120_000);
    await expect(service.token(accountId)).rejects.toThrow('renewal is not available yet');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.raw().accounts[0].identityPending).toBe(true);
  });

  it.each(['subject-one', 'different-account'])(
    'can reconnect unreadable stored credentials without an ID-token hint, still binding the saved subject: %s',
    async (subject) => {
      let nonce = '';
      const fetcher = vi.fn(async (url: string) =>
        url.endsWith('/oauth/token') ? json(tokenBody({ id_token: idToken({ nonce, sub: subject }) })) : json(jwks),
      );
      const f = fixture(fetcher as typeof fetch, false);
      const before = f.raw();
      const brokenCodec = {
        ...codec,
        decryptString: () => {
          throw new Error('fixture credential key unavailable');
        },
      };
      const service = new ChatGPTPlan(f.directory, brokenCodec, fetcher as typeof fetch, () => now);
      const login = service.login({ accountId }, async (url) => {
        const auth = new URL(url);
        expect(auth.searchParams.get('client_id')).toBe(clientId);
        expect(auth.searchParams.has('id_token_hint')).toBe(false);
        nonce = auth.searchParams.get('nonce')!;
        const callback = new URL(auth.searchParams.get('redirect_uri')!);
        callback.searchParams.set('state', auth.searchParams.get('state')!);
        callback.searchParams.set('code', 'fixture-reconnect');
        callback.searchParams.set('client_id', clientId);
        await (await fetch(callback)).text();
      });
      if (subject === 'subject-one') {
        await expect(login).resolves.toMatchObject({ success: true, accountId });
        expect(f.raw().accounts[0].clientId).toBe(clientId);
        expect(f.raw().accounts[0].encryptedTokens).not.toBe(before.accounts[0].encryptedTokens);
        expect(await f.service.token(accountId)).toBe('fixture-access');
      } else {
        await expect(login).rejects.toThrow('does not match');
        expect(f.raw()).toEqual(before);
      }
    },
  );
  it.each(['valid', 'missing', 'different-subject'])(
    'renews expired pending identity after a JWKS outage and requires replacement validation: %s',
    async (replacement) => {
      let clock = now;
      const nextIdentity =
        replacement === 'missing'
          ? undefined
          : idToken({
              iat: (now + 120_000) / 1000,
              exp: (now + 120_000) / 1000 + 3600,
              sub: replacement === 'different-subject' ? 'other-subject' : 'subject-one',
            });
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          json(
            tokenBody({
              access_token: 'pending-access',
              refresh_token: 'pending-refresh',
              id_token: idToken({ exp: now / 1000 + 60 }),
            }),
          ),
        )
        .mockResolvedValueOnce(json({ error: 'temporary' }, 503))
        .mockResolvedValueOnce(json(jwks))
        .mockResolvedValueOnce(
          json(tokenBody({ access_token: 'fresh-access', refresh_token: 'fresh-refresh', id_token: nextIdentity })),
        )
        .mockResolvedValueOnce(json(jwks));
      const f = fixture(fetcher as typeof fetch);
      const service = new ChatGPTPlan(f.directory, codec, fetcher as typeof fetch, () => clock);
      await expect(service.token(accountId)).rejects.toMatchObject({ status: 503 });
      expect(f.raw().accounts[0].identityPending).toBe(true);
      clock += 120_000; // Access token remains unexpired; the pending identity token has expired.
      if (replacement === 'valid') {
        await expect(service.token(accountId)).resolves.toBe('fresh-access');
        expect(f.raw().accounts[0].identityPending).toBe(false);
      } else if (replacement === 'missing') {
        await expect(service.token(accountId)).rejects.toMatchObject({ status: 401 });
        expect(f.raw().accounts[0].identityPending).toBe(true);
        expect(f.raw().accounts[0].planUsage).toBe(false);
        expect(codec.decryptString(f.raw().accounts[0].encryptedTokens)).toContain('fresh-refresh');
      } else {
        await expect(service.token(accountId)).rejects.toThrow('identity changed');
        expect(f.raw().accounts[0].encryptedTokens).toBeUndefined();
      }
      expect(fetcher).toHaveBeenCalledTimes(5);
    },
  );

  it.each(['subject-one', 'different-account'])(
    'reauthorizes the saved registration and rejects account switching: %s',
    async (subject) => {
      let nonce = '';
      const fetcher = vi.fn(async (url: string) =>
        url.endsWith('/oauth/token') ? json(tokenBody({ id_token: idToken({ nonce, sub: subject }) })) : json(jwks),
      );
      const f = fixture(fetcher as typeof fetch, false);
      const before = f.raw();
      const result = f.service.login({ accountId }, async (url) => {
        const auth = new URL(url);
        expect(auth.searchParams.get('client_id')).toBe(clientId);
        expect(auth.searchParams.has('agent_name_hint')).toBe(false);
        expect(auth.searchParams.get('ext_agent_host_id')).toBe(before.hostId);
        expect(auth.searchParams.get('id_token_hint')).toBeTruthy();
        nonce = auth.searchParams.get('nonce')!;
        const callback = new URL(auth.searchParams.get('redirect_uri')!);
        callback.searchParams.set('state', auth.searchParams.get('state')!);
        callback.searchParams.set('code', 'fixture-code');
        callback.searchParams.set('client_id', clientId);
        await (await fetch(callback)).text();
      });
      if (subject === 'subject-one') {
        expect(await result).toMatchObject({ accountId, success: true });
        expect(f.raw().accounts).toHaveLength(1);
        expect(f.raw().hostId).toBe(before.hostId);
      } else {
        await expect(result).rejects.toThrow('does not match');
        expect(f.raw()).toEqual(before);
      }
    },
  );
  it('cancels a pending browser sign-in without replacing the saved account', async () => {
    const fetcher = vi.fn();
    const f = fixture(fetcher as typeof fetch, false);
    const before = f.raw();
    await expect(
      f.service.login({ accountId }, async () => {
        f.service.cancelLogin();
      }),
    ).rejects.toThrow('cancelled');
    expect(f.raw()).toEqual(before);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('retains rotated credentials after transient identity validation failure, but never uses them before validation', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(tokenBody({ access_token: 'rotated' })))
      .mockResolvedValueOnce(json({ error: 'temporary' }, 503))
      .mockResolvedValueOnce(json(jwks));
    const f = fixture(fetcher as typeof fetch);
    await expect(f.service.token(accountId)).rejects.toMatchObject({ status: 503 });
    expect(f.raw().accounts[0].identityPending).toBe(true);
    expect(f.raw().accounts[0].planUsage).toBe(false);
    expect(await f.service.token(accountId)).toBe('rotated');
    expect(f.raw().accounts[0].identityPending).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('retries transient revocation failures within a bounded budget before clearing local credentials', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ revocation_endpoint: 'https://auth.openai.com/api/accounts/oauth/revoke' }))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    const f = fixture(fetcher as typeof fetch, false);
    expect((await f.service.disconnect(accountId)).revoked).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(f.raw().accounts[0].encryptedTokens).toBeUndefined();
  });
  it('persists a confirmed usage pause across restart until the user explicitly requests retry', async () => {
    const fetcher = vi.fn();
    const f = fixture(fetcher as typeof fetch, false);
    await f.service.pauseUsage(accountId);
    const restarted = new ChatGPTPlan(f.directory, codec, fetcher as typeof fetch, () => now);
    await expect(restarted.token(accountId)).rejects.toMatchObject({ status: 429 });
    expect(fetcher).not.toHaveBeenCalled();
    await restarted.resumeUsage(accountId);
    expect(await restarted.token(accountId)).toBe('fixture-access');
  });
  it('serializes rotating refreshes across service instances and never returns tokens from account listings', async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.body as URLSearchParams).get('client_id')).toBe(clientId);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return json(tokenBody({ access_token: 'rotated-access', refresh_token: 'rotated-refresh', id_token: undefined }));
    });
    const f = fixture(fetcher as typeof fetch);
    const second = new ChatGPTPlan(f.directory, codec, fetcher as typeof fetch, () => now);
    expect(await Promise.all([f.service.token(accountId), second.token(accountId)])).toEqual([
      'rotated-access',
      'rotated-access',
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.service.list())).not.toMatch(/accessToken|refreshToken|clientId|subject/);
    expect(fs.readFileSync(f.filename, 'utf8')).not.toContain('rotated-refresh');
    expect(codec.decryptString(f.raw().accounts[0].encryptedTokens)).toContain('rotated-refresh');
  });
  it('preserves tokens on a temporary failure but clears a revoked grant and retains its registration', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ error: 'temporary' }, 503))
      .mockResolvedValueOnce(json({ error: 'invalid_grant' }, 400));
    const f = fixture(fetcher as typeof fetch);
    const before = f.raw();
    await expect(f.service.token(accountId)).rejects.toMatchObject({ status: 503 });
    expect(f.raw()).toEqual(before);
    await expect(f.service.token(accountId)).rejects.toMatchObject({ code: 'chatgpt_refresh_revoked' });
    expect(f.raw().accounts[0].clientId).toBe(clientId);
    expect(f.raw().accounts[0].encryptedTokens).toBeUndefined();
    await expect(f.service.token(accountId)).rejects.toThrow('Reconnect');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('does not use identity-only consent or a missing account for inference', async () => {
    const fetcher = vi.fn();
    const f = fixture(fetcher as typeof fetch, false, ['openid']);
    await expect(f.service.token(accountId)).rejects.toThrow('not authorized');
    await expect(f.service.token('missing')).rejects.toThrow('Select a saved');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cancels local work on sign-out and clears tokens even when remote revocation cannot be confirmed', async () => {
    const fetcher = vi.fn(async () => {
      throw new Error('network unavailable');
    });
    const f = fixture(fetcher as typeof fetch, false);
    const cancel = vi.fn();
    const unsubscribe = f.service.onSignOut(accountId, cancel);
    const result = await f.service.disconnect(accountId);
    unsubscribe();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result.revoked).toBe(false);
    expect(f.raw().accounts[0].encryptedTokens).toBeUndefined();
    expect(f.raw().hostId).toBe(`urn:uuid:${accountId}`);
  });
});
