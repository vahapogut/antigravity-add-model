/** Official Sign in with ChatGPT flow for an OSS/local application. No Codex credential reuse. */
import * as http from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import { Readable } from 'node:stream';
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';

export const CHATGPT_ISSUER = 'https://auth.openai.com';
export const CHATGPT_RESOURCE = 'https://api.openai.com/v1';
export const CHATGPT_RESPONSES = `${CHATGPT_RESOURCE}/responses`;
export const CHATGPT_USAGE = 'https://chatgpt.com/settings/usage';
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${CHATGPT_PLAN_SCOPE}`;
export type Fetcher = typeof fetch;
/** Trust the user's OS roots as well as Node's bundled roots; never disable chain/hostname verification. */
export function chatgptTLSOptions(): Pick<https.RequestOptions, 'ca'> {
  const roots = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('system') : [];
  return roots.length ? { ca: [...tls.rootCertificates, ...roots] } : {};
}

/** Node fetch ignores OS trust on some Electron builds. Keep transport trust consistent with inference. */
export const fetchChatGPT: Fetcher = async (input, init: RequestInit = {}) => {
  const url = new URL(String(input));
  if (url.protocol !== 'https:' || !['auth.openai.com', 'api.openai.com'].includes(url.hostname))
    throw new Error('Unsupported ChatGPT endpoint');
  init.signal?.throwIfAborted();
  if (init.body != null && typeof init.body !== 'string' && !(init.body instanceof URLSearchParams))
    throw new Error('Unsupported ChatGPT request body');
  const body = init.body instanceof URLSearchParams ? init.body.toString() : (init.body as string | undefined);
  return new Promise<Response>((resolve, reject) => {
    const request = https.request(
      url,
      {
        ...chatgptTLSOptions(),
        method: init.method || 'GET',
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        signal: init.signal || undefined,
      },
      (response) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers))
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        resolve(
          new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, {
            status: response.statusCode || 502,
            headers,
          }),
        );
      },
    );
    request.on('error', reject);
    request.end(body);
  });
};
export interface ChatGPTTokens {
  earliestRefreshAt?: number;
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expiresAt: number;
  scopes: string[];
}
export interface ChatGPTRegistration {
  clientId: string;
  subject: string;
  email?: string;
  tokens?: ChatGPTTokens;
}

export class ChatGPTError extends Error {
  constructor(
    message: string,
    readonly status = 401,
    readonly code = 'chatgpt_sign_in_required',
    readonly requestId?: string,
  ) {
    super(message);
  }
}

/** Error text deliberately excludes server bodies, URLs, and credentials. */
export async function chatgptJSON(
  url: string,
  init: RequestInit = {},
  fetcher: Fetcher = fetchChatGPT,
): Promise<Record<string, unknown>> {
  const signal = AbortSignal.any([AbortSignal.timeout(15_000), ...(init.signal ? [init.signal] : [])]);
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal, redirect: 'error' });
  } catch (error) {
    const code =
      (error as { code?: string; cause?: { code?: string } })?.cause?.code || (error as { code?: string })?.code;
    const message = init.signal?.aborted
      ? 'ChatGPT request was cancelled.'
      : ['SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED'].includes(code || '')
        ? 'ChatGPT TLS certificate validation failed. Check the system trust store or HTTPS inspection certificate.'
        : ['ENOTFOUND', 'EAI_AGAIN'].includes(code || '')
          ? 'ChatGPT hostname could not be resolved. Check DNS and retry.'
          : 'ChatGPT connection failed or timed out. Check the network and retry.';
    throw new ChatGPTError(message, 503, 'chatgpt_connection_failed');
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (reader)
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 2 * 1024 * 1024) {
          await reader.cancel();
          throw new ChatGPTError('ChatGPT response exceeded the size limit.', 502);
        }
        chunks.push(next.value);
      }
  } catch (error) {
    if (error instanceof ChatGPTError) throw error;
    throw new ChatGPTError('ChatGPT response was interrupted. Retry later.', 503);
  } finally {
    reader?.releaseLock();
  }
  const bytes = Buffer.concat(chunks).toString('utf8');
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(bytes);
  } catch {
    throw new ChatGPTError('ChatGPT returned an invalid response.', 502);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new ChatGPTError('ChatGPT returned an invalid response.', 502);
  if (!response.ok) {
    const detail = body.error && typeof body.error === 'object' ? (body.error as Record<string, unknown>) : {};
    const code = typeof body.error === 'string' ? body.error : typeof detail.code === 'string' ? detail.code : '';
    const terminal = [
      'invalid_grant',
      'invalid_refresh_token',
      'token_expired',
      'refresh_token_expired',
      'refresh_token_invalidated',
      'refresh_token_reused',
    ].includes(code);
    throw new ChatGPTError(
      terminal
        ? 'ChatGPT access expired or was revoked. Reconnect this account.'
        : 'ChatGPT request was not accepted. Check access or retry later.',
      response.status,
      terminal ? 'chatgpt_refresh_revoked' : 'chatgpt_request_failed',
    );
  }
  return body;
}

function secret(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length < 128 * 1024 && !/[\r\n]/.test(value);
}
export function parseChatGPTTokens(
  body: Record<string, unknown>,
  now: number,
  previous?: ChatGPTTokens,
): ChatGPTTokens {
  if (
    !secret(body.access_token) ||
    !secret(body.refresh_token) ||
    body.token_type?.toString().toLowerCase() !== 'bearer' ||
    !Number.isFinite(body.expires_in) ||
    Number(body.expires_in) <= 0 ||
    Number(body.expires_in) > 86400 ||
    (!secret(body.id_token) && !previous?.idToken)
  )
    throw new ChatGPTError('ChatGPT returned an incomplete token set.', 502);
  return {
    ...(typeof body.earliest_refresh_at === 'number' &&
    Number.isFinite(body.earliest_refresh_at) &&
    body.earliest_refresh_at > 0
      ? {
          earliestRefreshAt:
            body.earliest_refresh_at < 1e12 ? body.earliest_refresh_at * 1000 : body.earliest_refresh_at,
        }
      : {}),
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    idToken: secret(body.id_token) ? body.id_token : previous!.idToken,
    expiresAt: now + Number(body.expires_in) * 1000,
    scopes: typeof body.scope === 'string' ? body.scope.split(/\s+/).filter(Boolean) : previous?.scopes || [],
  };
}

/** Standard RS256 verification using Node's crypto library and the issuer's fixed JWKS endpoint. */
export function verifyChatGPTIdentity(
  jwt: string,
  clientId: string,
  nonce: string | undefined,
  jwks: { keys?: unknown[] },
  now = Date.now(),
) {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3 || jwt.length > 128 * 1024 || parts.some((part) => !/^[\w-]+$/.test(part)))
      throw new Error();
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit !== undefined) throw new Error();
    const keys = (jwks.keys || []).filter(
      (value): value is JsonWebKey & { kid: string; alg?: string; use?: string } => {
        if (!value || typeof value !== 'object') return false;
        const key = value as Record<string, unknown>;
        return (
          key.kid === header.kid &&
          key.kty === 'RSA' &&
          (!key.alg || key.alg === 'RS256') &&
          (!key.use || key.use === 'sig')
        );
      },
    );
    if (keys.length !== 1) throw new Error();
    const publicKey = createPublicKey({ key: keys[0] as JsonWebKey, format: 'jwk' });
    if (!verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url')))
      throw new Error();
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      claims.iss !== CHATGPT_ISSUER ||
      !audiences.includes(clientId) ||
      ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) ||
      !Number.isFinite(claims.iat) ||
      claims.iat * 1000 > now + 30_000 ||
      claims.iat >= claims.exp ||
      !Number.isFinite(claims.exp) ||
      claims.exp * 1000 <= now ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf * 1000 > now + 30_000)) ||
      (nonce !== undefined && claims.nonce !== nonce) ||
      typeof claims.sub !== 'string' ||
      !claims.sub ||
      claims.sub.length > 512
    )
      throw new Error();
    return {
      subject: claims.sub as string,
      ...(typeof claims.email === 'string' && claims.email.length <= 320 ? { email: claims.email as string } : {}),
    };
  } catch {
    throw new ChatGPTError('ChatGPT identity could not be verified. Start a new sign-in.');
  }
}

export async function validateChatGPTIdentity(
  tokens: ChatGPTTokens,
  clientId: string,
  nonce: string | undefined,
  fetcher: Fetcher,
  now: number,
) {
  const jwks = await chatgptJSON(`${CHATGPT_ISSUER}/.well-known/jwks.json`, {}, fetcher);
  return verifyChatGPTIdentity(
    tokens.idToken,
    clientId,
    nonce,
    { keys: Array.isArray(jwks.keys) ? jwks.keys : [] },
    now,
  );
}

export async function loginChatGPT(
  options: { hostId: string; registration?: ChatGPTRegistration; enablePlan?: boolean; signal?: AbortSignal },
  openBrowser: (url: string) => Promise<unknown>,
  fetcher: Fetcher = fetchChatGPT,
  now: () => number = Date.now,
): Promise<ChatGPTRegistration> {
  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  let server: http.Server;
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await new Promise<ChatGPTRegistration>((resolve, reject) => {
      let done = false;
      let consumed = false;
      let redirect = '';
      const finish = (error?: unknown, result?: ChatGPTRegistration) => {
        if (done) return;
        done = true;
        if (error) reject(error);
        else resolve(result!);
      };
      controller.signal.addEventListener('abort', () => finish(new ChatGPTError('ChatGPT sign-in cancelled.')), {
        once: true,
      });
      if (controller.signal.aborted) {
        finish(new ChatGPTError('ChatGPT sign-in cancelled.'));
        return;
      }
      server = http.createServer((req, res) => {
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        let url: URL;
        try {
          url = new URL(req.url || '/', redirect || 'http://127.0.0.1');
        } catch {
          res.writeHead(400);
          res.end('Invalid callback.');
          return;
        }
        const expected = new URL(redirect);
        const returned = url.searchParams.get('state') || '';
        const validState =
          /^[\w-]+$/.test(returned) &&
          returned.length === state.length &&
          timingSafeEqual(Buffer.from(returned), Buffer.from(state));
        if (
          req.method !== 'GET' ||
          url.pathname !== '/auth/callback' ||
          req.headers.host !== expected.host ||
          !validState
        ) {
          res.writeHead(400);
          res.end('Invalid callback.');
          return;
        }
        if (done || consumed) {
          res.writeHead(409);
          res.end('Sign-in already completed.');
          return;
        }
        consumed = true;
        if (url.searchParams.has('error')) {
          res.end('Sign-in was not completed. Return to the addon.');
          finish(new ChatGPTError('ChatGPT sign-in was declined.'));
          return;
        }
        const code = url.searchParams.get('code');
        const clientId = url.searchParams.get('client_id') || options.registration?.clientId;
        if (
          !code ||
          !clientId ||
          clientId === 'dynamic_agent_client' ||
          clientId.length > 512 ||
          (options.registration && clientId !== options.registration.clientId)
        ) {
          res.writeHead(400);
          res.end('Incomplete registration.');
          finish(new ChatGPTError('ChatGPT registration was incomplete.'));
          return;
        }
        res.end('Completing sign-in. You can return to the addon.');
        void (async () => {
          const body = await chatgptJSON(
            `${CHATGPT_ISSUER}/api/accounts/oauth/token`,
            {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                code,
                code_verifier: verifier,
                redirect_uri: redirect,
                resource: CHATGPT_RESOURCE,
              }),
            },
            fetcher,
          );
          const tokens = parseChatGPTTokens(body, now());
          const identity = await validateChatGPTIdentity(tokens, clientId, nonce, fetcher, now());
          if (options.registration && identity.subject !== options.registration.subject)
            throw new ChatGPTError('The signed-in account does not match the selected registration.');
          if (!controller.signal.aborted) finish(undefined, { clientId, ...identity, tokens });
        })().catch((error) => finish(error));
      });
      server.on('error', () => finish(new ChatGPTError('Could not start the local ChatGPT sign-in callback.', 503)));
      server.listen(0, '127.0.0.1', () => {
        if (done) return;
        redirect = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/auth/callback`;
        const url = new URL(`${CHATGPT_ISSUER}/api/accounts/authorize`);
        const params: Record<string, string> = {
          client_id: options.registration?.clientId || 'dynamic_agent_client',
          ext_agent_host_id: options.hostId,
          response_type: 'code',
          redirect_uri: redirect,
          scope: SCOPES,
          resource: CHATGPT_RESOURCE,
          state,
          nonce,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        };
        if (!options.registration) params.agent_name_hint = 'Antigravity Custom Models Addon';
        if (options.registration?.tokens?.idToken) params.id_token_hint = options.registration.tokens.idToken;
        if (options.enablePlan) params.prompt = 'consent';
        for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
        void openBrowser(url.toString()).catch(() =>
          finish(new ChatGPTError('Could not open ChatGPT sign-in in the browser.', 503)),
        );
      });
      timer = setTimeout(() => {
        finish(new ChatGPTError('ChatGPT sign-in timed out. Start again.'));
        controller.abort();
      }, 5 * 60_000);
      timer.unref();
    });
  } finally {
    clearTimeout(timer);
    controller.abort();
    options.signal?.removeEventListener('abort', abort);
    server?.close();
    server?.closeAllConnections();
  }
}
