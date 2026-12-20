import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ChatGPTPlan } from '../chatgptPlan';
import { parseChatGPTTokens, CHATGPT_PLAN_SCOPE } from '../chatgptOAuth';
import { now, clientId, accountId, codec, tokenBody, json, jwks } from './helpers/chatgpt-fixture';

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
