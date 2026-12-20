import { generateKeyPairSync, sign } from 'node:crypto';
import { CHATGPT_ISSUER, CHATGPT_PLAN_SCOPE } from '../../chatgptOAuth';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const now = 1_800_000_000_000;
export const clientId = 'oaiapp_fixture';
export const accountId = '11111111-1111-4111-8111-111111111111';
export const jwks = {
  keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256', use: 'sig' }],
};
export function idToken(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'fixture', ...header })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      iss: CHATGPT_ISSUER,
      aud: clientId,
      sub: 'subject-one',
      email: 'fixture@example.test',
      iat: now / 1000,
      exp: now / 1000 + 3600,
      nonce: 'nonce',
      ...claims,
    }),
  ).toString('base64url');
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), pair.privateKey).toString('base64url')}`;
}
export function tokenBody(overrides: Record<string, unknown> = {}) {
  return {
    access_token: 'fixture-access',
    refresh_token: 'fixture-refresh',
    id_token: idToken(),
    token_type: 'Bearer',
    expires_in: 3600,
    scope: `openid profile email offline_access resource.invoke ${CHATGPT_PLAN_SCOPE}`,
    ...overrides,
  };
}
export const codec = {
  encryptString: (value: string) => `fixture:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) => Buffer.from(value.replace(/^fixture:/, ''), 'base64').toString('utf8'),
};
export const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
