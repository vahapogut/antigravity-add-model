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
exports.ChatGPTError = exports.fetchChatGPT = exports.CHATGPT_PLAN_SCOPE = exports.CHATGPT_USAGE = exports.CHATGPT_RESPONSES = exports.CHATGPT_RESOURCE = exports.CHATGPT_ISSUER = void 0;
exports.chatgptTLSOptions = chatgptTLSOptions;
exports.chatgptJSON = chatgptJSON;
exports.parseChatGPTTokens = parseChatGPTTokens;
exports.verifyChatGPTIdentity = verifyChatGPTIdentity;
exports.validateChatGPTIdentity = validateChatGPTIdentity;
exports.loginChatGPT = loginChatGPT;
/** Official Sign in with ChatGPT flow for an OSS/local application. No Codex credential reuse. */
const http = __importStar(require("node:http"));
const https = __importStar(require("node:https"));
const tls = __importStar(require("node:tls"));
const node_stream_1 = require("node:stream");
const node_crypto_1 = require("node:crypto");
exports.CHATGPT_ISSUER = 'https://auth.openai.com';
exports.CHATGPT_RESOURCE = 'https://api.openai.com/v1';
exports.CHATGPT_RESPONSES = `${exports.CHATGPT_RESOURCE}/responses`;
exports.CHATGPT_USAGE = 'https://chatgpt.com/settings/usage';
exports.CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${exports.CHATGPT_PLAN_SCOPE}`;
/** Trust the user's OS roots as well as Node's bundled roots; never disable chain/hostname verification. */
function chatgptTLSOptions() {
    const roots = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('system') : [];
    return roots.length ? { ca: [...tls.rootCertificates, ...roots] } : {};
}
/** Node fetch ignores OS trust on some Electron builds. Keep transport trust consistent with inference. */
const fetchChatGPT = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.protocol !== 'https:' || !['auth.openai.com', 'api.openai.com'].includes(url.hostname))
        throw new Error('Unsupported ChatGPT endpoint');
    init.signal?.throwIfAborted();
    if (init.body != null && typeof init.body !== 'string' && !(init.body instanceof URLSearchParams))
        throw new Error('Unsupported ChatGPT request body');
    const body = init.body instanceof URLSearchParams ? init.body.toString() : init.body;
    return new Promise((resolve, reject) => {
        const request = https.request(url, {
            ...chatgptTLSOptions(),
            method: init.method || 'GET',
            headers: Object.fromEntries(new Headers(init.headers).entries()),
            signal: init.signal || undefined,
        }, (response) => {
            const headers = new Headers();
            for (const [name, value] of Object.entries(response.headers))
                if (value !== undefined)
                    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
            resolve(new Response(node_stream_1.Readable.toWeb(response), {
                status: response.statusCode || 502,
                headers,
            }));
        });
        request.on('error', reject);
        request.end(body);
    });
};
exports.fetchChatGPT = fetchChatGPT;
class ChatGPTError extends Error {
    constructor(message, status = 401, code = 'chatgpt_sign_in_required', requestId) {
        super(message);
        this.status = status;
        this.code = code;
        this.requestId = requestId;
    }
}
exports.ChatGPTError = ChatGPTError;
/** Error text deliberately excludes server bodies, URLs, and credentials. */
async function chatgptJSON(url, init = {}, fetcher = exports.fetchChatGPT) {
    const signal = AbortSignal.any([AbortSignal.timeout(15000), ...(init.signal ? [init.signal] : [])]);
    let response;
    try {
        response = await fetcher(url, { ...init, signal, redirect: 'error' });
    }
    catch (error) {
        const code = error?.cause?.code || error?.code;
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
    const chunks = [];
    let size = 0;
    try {
        if (reader)
            for (;;) {
                const next = await reader.read();
                if (next.done)
                    break;
                size += next.value.byteLength;
                if (size > 2 * 1024 * 1024) {
                    await reader.cancel();
                    throw new ChatGPTError('ChatGPT response exceeded the size limit.', 502);
                }
                chunks.push(next.value);
            }
    }
    catch (error) {
        if (error instanceof ChatGPTError)
            throw error;
        throw new ChatGPTError('ChatGPT response was interrupted. Retry later.', 503);
    }
    finally {
        reader?.releaseLock();
    }
    const bytes = Buffer.concat(chunks).toString('utf8');
    let body;
    try {
        body = JSON.parse(bytes);
    }
    catch {
        throw new ChatGPTError('ChatGPT returned an invalid response.', 502);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new ChatGPTError('ChatGPT returned an invalid response.', 502);
    if (!response.ok) {
        const detail = body.error && typeof body.error === 'object' ? body.error : {};
        const code = typeof body.error === 'string' ? body.error : typeof detail.code === 'string' ? detail.code : '';
        const terminal = [
            'invalid_grant',
            'invalid_refresh_token',
            'token_expired',
            'refresh_token_expired',
            'refresh_token_invalidated',
            'refresh_token_reused',
        ].includes(code);
        throw new ChatGPTError(terminal
            ? 'ChatGPT access expired or was revoked. Reconnect this account.'
            : 'ChatGPT request was not accepted. Check access or retry later.', response.status, terminal ? 'chatgpt_refresh_revoked' : 'chatgpt_request_failed');
    }
    return body;
}
function secret(value) {
    return typeof value === 'string' && value.length > 0 && value.length < 128 * 1024 && !/[\r\n]/.test(value);
}
function parseChatGPTTokens(body, now, previous) {
    if (!secret(body.access_token) ||
        !secret(body.refresh_token) ||
        body.token_type?.toString().toLowerCase() !== 'bearer' ||
        !Number.isFinite(body.expires_in) ||
        Number(body.expires_in) <= 0 ||
        Number(body.expires_in) > 86400 ||
        (!secret(body.id_token) && !previous?.idToken))
        throw new ChatGPTError('ChatGPT returned an incomplete token set.', 502);
    return {
        ...(typeof body.earliest_refresh_at === 'number' &&
            Number.isFinite(body.earliest_refresh_at) &&
            body.earliest_refresh_at > 0
            ? {
                earliestRefreshAt: body.earliest_refresh_at < 1e12 ? body.earliest_refresh_at * 1000 : body.earliest_refresh_at,
            }
            : {}),
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        idToken: secret(body.id_token) ? body.id_token : previous.idToken,
        expiresAt: now + Number(body.expires_in) * 1000,
        scopes: typeof body.scope === 'string' ? body.scope.split(/\s+/).filter(Boolean) : previous?.scopes || [],
    };
}
/** Standard RS256 verification using Node's crypto library and the issuer's fixed JWKS endpoint. */
function verifyChatGPTIdentity(jwt, clientId, nonce, jwks, now = Date.now()) {
    try {
        const parts = jwt.split('.');
        if (parts.length !== 3 || jwt.length > 128 * 1024 || parts.some((part) => !/^[\w-]+$/.test(part)))
            throw new Error();
        const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.crit !== undefined)
            throw new Error();
        const keys = (jwks.keys || []).filter((value) => {
            if (!value || typeof value !== 'object')
                return false;
            const key = value;
            return (key.kid === header.kid &&
                key.kty === 'RSA' &&
                (!key.alg || key.alg === 'RS256') &&
                (!key.use || key.use === 'sig'));
        });
        if (keys.length !== 1)
            throw new Error();
        const publicKey = (0, node_crypto_1.createPublicKey)({ key: keys[0], format: 'jwk' });
        if (!(0, node_crypto_1.verify)('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url')))
            throw new Error();
        const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
        if (claims.iss !== exports.CHATGPT_ISSUER ||
            !audiences.includes(clientId) ||
            ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) ||
            !Number.isFinite(claims.iat) ||
            claims.iat * 1000 > now + 30000 ||
            claims.iat >= claims.exp ||
            !Number.isFinite(claims.exp) ||
            claims.exp * 1000 <= now ||
            (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf * 1000 > now + 30000)) ||
            (nonce !== undefined && claims.nonce !== nonce) ||
            typeof claims.sub !== 'string' ||
            !claims.sub ||
            claims.sub.length > 512)
            throw new Error();
        return {
            subject: claims.sub,
            ...(typeof claims.email === 'string' && claims.email.length <= 320 ? { email: claims.email } : {}),
        };
    }
    catch {
        throw new ChatGPTError('ChatGPT identity could not be verified. Start a new sign-in.');
    }
}
async function validateChatGPTIdentity(tokens, clientId, nonce, fetcher, now) {
    const jwks = await chatgptJSON(`${exports.CHATGPT_ISSUER}/.well-known/jwks.json`, {}, fetcher);
    return verifyChatGPTIdentity(tokens.idToken, clientId, nonce, { keys: Array.isArray(jwks.keys) ? jwks.keys : [] }, now);
}
async function loginChatGPT(options, openBrowser, fetcher = exports.fetchChatGPT, now = Date.now) {
    const state = (0, node_crypto_1.randomBytes)(32).toString('base64url');
    const nonce = (0, node_crypto_1.randomBytes)(32).toString('base64url');
    const verifier = (0, node_crypto_1.randomBytes)(48).toString('base64url');
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted)
        controller.abort();
    let server;
    let timer;
    try {
        return await new Promise((resolve, reject) => {
            let done = false;
            let consumed = false;
            let redirect = '';
            const finish = (error, result) => {
                if (done)
                    return;
                done = true;
                if (error)
                    reject(error);
                else
                    resolve(result);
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
                let url;
                try {
                    url = new URL(req.url || '/', redirect || 'http://127.0.0.1');
                }
                catch {
                    res.writeHead(400);
                    res.end('Invalid callback.');
                    return;
                }
                const expected = new URL(redirect);
                const returned = url.searchParams.get('state') || '';
                const validState = /^[\w-]+$/.test(returned) &&
                    returned.length === state.length &&
                    (0, node_crypto_1.timingSafeEqual)(Buffer.from(returned), Buffer.from(state));
                if (req.method !== 'GET' ||
                    url.pathname !== '/auth/callback' ||
                    req.headers.host !== expected.host ||
                    !validState) {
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
                if (!code ||
                    !clientId ||
                    clientId === 'dynamic_agent_client' ||
                    clientId.length > 512 ||
                    (options.registration && clientId !== options.registration.clientId)) {
                    res.writeHead(400);
                    res.end('Incomplete registration.');
                    finish(new ChatGPTError('ChatGPT registration was incomplete.'));
                    return;
                }
                res.end('Completing sign-in. You can return to the addon.');
                void (async () => {
                    const body = await chatgptJSON(`${exports.CHATGPT_ISSUER}/api/accounts/oauth/token`, {
                        method: 'POST',
                        signal: controller.signal,
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams({
                            grant_type: 'authorization_code',
                            client_id: clientId,
                            code,
                            code_verifier: verifier,
                            redirect_uri: redirect,
                            resource: exports.CHATGPT_RESOURCE,
                        }),
                    }, fetcher);
                    const tokens = parseChatGPTTokens(body, now());
                    const identity = await validateChatGPTIdentity(tokens, clientId, nonce, fetcher, now());
                    if (options.registration && identity.subject !== options.registration.subject)
                        throw new ChatGPTError('The signed-in account does not match the selected registration.');
                    if (!controller.signal.aborted)
                        finish(undefined, { clientId, ...identity, tokens });
                })().catch((error) => finish(error));
            });
            server.on('error', () => finish(new ChatGPTError('Could not start the local ChatGPT sign-in callback.', 503)));
            server.listen(0, '127.0.0.1', () => {
                if (done)
                    return;
                redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
                const url = new URL(`${exports.CHATGPT_ISSUER}/api/accounts/authorize`);
                const params = {
                    client_id: options.registration?.clientId || 'dynamic_agent_client',
                    ext_agent_host_id: options.hostId,
                    response_type: 'code',
                    redirect_uri: redirect,
                    scope: SCOPES,
                    resource: exports.CHATGPT_RESOURCE,
                    state,
                    nonce,
                    code_challenge_method: 'S256',
                    code_challenge: (0, node_crypto_1.createHash)('sha256').update(verifier).digest('base64url'),
                };
                if (!options.registration)
                    params.agent_name_hint = 'Antigravity Custom Models Addon';
                if (options.registration?.tokens?.idToken)
                    params.id_token_hint = options.registration.tokens.idToken;
                if (options.enablePlan)
                    params.prompt = 'consent';
                for (const [key, value] of Object.entries(params))
                    url.searchParams.set(key, value);
                void openBrowser(url.toString()).catch(() => finish(new ChatGPTError('Could not open ChatGPT sign-in in the browser.', 503)));
            });
            timer = setTimeout(() => {
                finish(new ChatGPTError('ChatGPT sign-in timed out. Start again.'));
                controller.abort();
            }, 5 * 60000);
            timer.unref();
        });
    }
    finally {
        clearTimeout(timer);
        controller.abort();
        options.signal?.removeEventListener('abort', abort);
        server?.close();
        server?.closeAllConnections();
    }
}
//# sourceMappingURL=chatgptOAuth.js.map