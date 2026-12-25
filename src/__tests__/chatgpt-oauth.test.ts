import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import * as tls from 'node:tls';
import { chatgptTLSOptions, fetchChatGPT } from '../chatgptOAuth';
import { loginChatGPT, verifyChatGPTIdentity, parseChatGPTTokens, chatgptJSON, CHATGPT_ISSUER } from '../chatgptOAuth';
import { now, clientId, idToken, jwks, tokenBody, json } from './helpers/chatgpt-fixture';

describe('official ChatGPT OSS sign-in', () => {
  it('uses OS and bundled trusted roots without disabling TLS verification, and limits its transport to official hosts', async () => {
    const options = chatgptTLSOptions();
    if (typeof tls.getCACertificates === 'function' && tls.getCACertificates('system').length)
      expect(options.ca).toEqual([...tls.rootCertificates, ...tls.getCACertificates('system')]);
    expect(options).not.toHaveProperty('rejectUnauthorized');
    await expect(fetchChatGPT('https://untrusted.example/')).rejects.toThrow('Unsupported');
  });
  it('reports TLS failures separately from cancellation without exposing the network error body', async () => {
    const broken = vi.fn(async () => {
      throw Object.assign(new Error('private-network-detail'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' });
    });
    await expect(chatgptJSON('https://api.openai.com/v1/models', {}, broken as typeof fetch)).rejects.toMatchObject({
      message: expect.stringContaining('TLS certificate validation failed'),
    });
    await expect(chatgptJSON('https://api.openai.com/v1/models', {}, broken as typeof fetch)).rejects.not.toThrow(
      'private-network-detail',
    );
  });
  it.each([
    [{ iss: 'https://not-openai.example' }, {}],
    [{ aud: 'other-client' }, {}],
    [{ nonce: 'other' }, {}],
    [{ exp: now / 1000 - 1 }, {}],
    [{ nbf: now / 1000 + 300 }, {}],
    [{ aud: [clientId, 'other'] }, {}],
    [{}, { alg: 'none' }],
    [{}, { kid: 'unknown' }],
    [{}, { crit: ['unknown'] }],
  ])('rejects an invalid ID token contract: %j', (claims, header) => {
    expect(() => verifyChatGPTIdentity(idToken(claims, header), clientId, 'nonce', jwks, now)).toThrow(
      'could not be verified',
    );
  });
  it('verifies the issuer signature and identity without trusting unsigned claims', () => {
    expect(verifyChatGPTIdentity(idToken(), clientId, 'nonce', jwks, now).subject).toBe('subject-one');
    const token = idToken();
    expect(() => verifyChatGPTIdentity(`${token.slice(0, -8)}badvalue`, clientId, 'nonce', jwks, now)).toThrow();
  });
  it('registers through an ephemeral loopback callback, validates state/PKCE/nonce and returns only the issued registration', async () => {
    let nonce = '';
    let challenge = '';
    let callback = '';
    let calls = 0;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls++;
      if (url.endsWith('/oauth/token')) {
        const params = init!.body as URLSearchParams;
        expect(params.get('client_id')).toBe(clientId);
        expect(params.get('redirect_uri')).toBe(callback);
        expect(createHash('sha256').update(params.get('code_verifier')!).digest('base64url')).toBe(challenge);
        return json(tokenBody({ id_token: idToken({ nonce }) }));
      }
      expect(url).toBe(`${CHATGPT_ISSUER}/.well-known/jwks.json`);
      return json(jwks);
    });
    const result = await loginChatGPT(
      { hostId: 'urn:uuid:11111111-1111-4111-8111-111111111111' },
      async (url) => {
        const authorization = new URL(url);
        expect(authorization.origin).toBe(CHATGPT_ISSUER);
        expect(authorization.searchParams.get('client_id')).toBe('dynamic_agent_client');
        expect(authorization.searchParams.get('agent_name_hint')).toBe('Antigravity Custom Models Addon');
        callback = authorization.searchParams.get('redirect_uri')!;
        expect(new URL(callback).hostname).toBe('127.0.0.1');
        nonce = authorization.searchParams.get('nonce')!;
        challenge = authorization.searchParams.get('code_challenge')!;
        const bad = await fetch(`${callback}?state=${encodeURIComponent('é'.repeat(43))}`);
        await bad.text();
        expect(bad.status).toBe(400);
        expect(calls).toBe(0);
        const valid = new URL(callback);
        valid.searchParams.set('state', authorization.searchParams.get('state')!);
        valid.searchParams.set('code', 'fixture-code');
        valid.searchParams.set('client_id', clientId);
        const response = await fetch(valid);
        expect(response.status).toBe(200);
        await response.text();
      },
      fetcher as typeof fetch,
      () => now,
    );
    expect(result.clientId).toBe(clientId);
    expect(result.subject).toBe('subject-one');
    expect(result.tokens?.accessToken).toBe('fixture-access');
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(fetch(callback)).rejects.toThrow();
  });
  it('can cancel before starting a callback without opening the browser', async () => {
    const abort = new AbortController();
    abort.abort();
    const open = vi.fn();
    await expect(loginChatGPT({ hostId: 'fixture', signal: abort.signal }, open)).rejects.toThrow('cancelled');
    expect(open).not.toHaveBeenCalled();
  });
  it('rejects incomplete tokens and never includes upstream secrets in error messages', async () => {
    expect(() => parseChatGPTTokens(tokenBody({ refresh_token: '' }), now)).toThrow('incomplete');
    await expect(
      chatgptJSON('https://fixture.example', {}, (async () =>
        json({ error: 'invalid_grant', secret: 'private-secret' }, 400)) as typeof fetch),
    ).rejects.toMatchObject({
      code: 'chatgpt_refresh_revoked',
      message: expect.not.stringContaining('private-secret'),
    });
  });
});
