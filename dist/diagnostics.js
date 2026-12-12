"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordProviderRateLimit = recordProviderRateLimit;
exports.beginDiagnosticRequest = beginDiagnosticRequest;
exports.getDiagnostics = getDiagnostics;
exports.getRecentModelNames = getRecentModelNames;
exports.clearDiagnostics = clearDiagnostics;
/** Process-local, bounded diagnostics. No prompts, response text, URLs or credentials are retained. */
const node_crypto_1 = require("node:crypto");
const MAX_REQUESTS = 200;
const requests = [];
const providerLimits = new Map();
function parseHeaderNumber(headers, names) {
    for (const name of names) {
        const raw = headers[name];
        const value = Array.isArray(raw) ? raw[0] : raw;
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
            return value;
        if (typeof value === 'string' && value.trim()) {
            const parsed = Number(value.trim());
            if (Number.isFinite(parsed) && parsed >= 0)
                return parsed;
        }
    }
    return undefined;
}
function parseResetTimestamp(headers, names, now) {
    for (const name of names) {
        const raw = headers[name];
        const value = Array.isArray(raw) ? raw[0] : raw;
        if (typeof value !== 'string' || !value.trim())
            continue;
        const text = value.trim();
        const secs = Number(text);
        if (Number.isFinite(secs) && secs >= 0) {
            return secs > 1e9 ? Math.round(secs * 1000) : now + Math.round(secs * 1000);
        }
        const durMatch = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?(?:(\d+)ms)?$/i);
        if (durMatch && (durMatch[1] || durMatch[2] || durMatch[3] || durMatch[4])) {
            const ms = Number(durMatch[1] || 0) * 3600000 +
                Number(durMatch[2] || 0) * 60000 +
                Number(durMatch[3] || 0) * 1000 +
                Number(durMatch[4] || 0);
            if (ms > 0)
                return now + Math.round(ms);
        }
        const parsedDate = Date.parse(text);
        if (Number.isFinite(parsedDate) && parsedDate > now)
            return parsedDate;
    }
    return undefined;
}
function recordProviderRateLimit(input) {
    const provider = label(input.provider || 'custom').toLowerCase();
    if (!provider)
        return;
    const now = Date.now();
    const prev = providerLimits.get(provider);
    const rawHeaders = input.headers || {};
    const headers = {};
    for (const [k, v] of Object.entries(rawHeaders))
        headers[k.toLowerCase()] = v;
    const limitRequests = parseHeaderNumber(headers, [
        'x-ratelimit-limit-requests',
        'anthropic-ratelimit-requests-limit',
        'x-ratelimit-limit',
    ]);
    const remainingRequests = parseHeaderNumber(headers, [
        'x-ratelimit-remaining-requests',
        'anthropic-ratelimit-requests-remaining',
        'x-ratelimit-remaining',
    ]);
    const limitTokens = parseHeaderNumber(headers, [
        'x-ratelimit-limit-tokens',
        'anthropic-ratelimit-tokens-limit',
    ]);
    const remainingTokens = parseHeaderNumber(headers, [
        'x-ratelimit-remaining-tokens',
        'anthropic-ratelimit-tokens-remaining',
    ]);
    const resetAt = parseResetTimestamp(headers, [
        'retry-after',
        'x-ratelimit-reset-requests',
        'x-ratelimit-reset-tokens',
        'x-ratelimit-reset',
        'anthropic-ratelimit-requests-reset',
        'anthropic-ratelimit-tokens-reset',
    ], now);
    const is429 = input.status === 429;
    const next = {
        provider,
        model: label(input.model || prev?.model || ''),
        status: input.status,
        rateLimited: is429 || (remainingRequests !== undefined && remainingRequests <= 0) || (remainingTokens !== undefined && remainingTokens <= 0),
        limitRequests: limitRequests ?? prev?.limitRequests,
        remainingRequests: is429 ? 0 : (remainingRequests ?? prev?.remainingRequests),
        limitTokens: limitTokens ?? prev?.limitTokens,
        remainingTokens: is429 ? 0 : (remainingTokens ?? prev?.remainingTokens),
        resetAt: resetAt ?? (is429 ? now + 60000 : prev?.resetAt && prev.resetAt > now ? prev.resetAt : undefined),
        updatedAt: now,
        requestsUsed: (prev?.requestsUsed || 0) + 1,
        tokensUsed: (prev?.tokensUsed || 0) + (count(input.tokensUsed) || 0),
        rateLimitHits: (prev?.rateLimitHits || 0) + (is429 ? 1 : 0),
    };
    providerLimits.set(provider, next);
}
let epoch = 0;
let active = 0;
let startedAt = Date.now();
const label = (value) => String(value)
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 160);
const count = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
function beginDiagnosticRequest(input) {
    const timestamp = Date.now();
    const requestEpoch = epoch;
    const usage = {};
    let finished = false;
    active += 1;
    const update = (key, value) => {
        const measured = count(value);
        if (measured !== undefined)
            usage[key] = Math.max(usage[key] ?? 0, measured);
    };
    return {
        /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
        resetUsage() {
            if (finished)
                return;
            delete usage.inputTokens;
            delete usage.outputTokens;
            delete usage.cachedTokens;
        },
        observe(value, format) {
            if (finished || !value || typeof value !== 'object')
                return;
            const raw = object(value);
            const data = raw.response && typeof raw.response === 'object' ? object(raw.response) : raw;
            if (format === 'openai') {
                const u = object(data.usage);
                update('inputTokens', u.prompt_tokens);
                update('outputTokens', u.completion_tokens);
                update('cachedTokens', object(u.prompt_tokens_details).cached_tokens);
            }
            else if (format === 'responses') {
                const u = object(data.usage);
                update('inputTokens', u.input_tokens);
                update('outputTokens', u.output_tokens);
                update('cachedTokens', object(u.input_tokens_details).cached_tokens);
            }
            else if (format === 'anthropic') {
                const u = object(data.usage || object(data.message).usage);
                const uncached = count(u.input_tokens);
                if (uncached !== undefined)
                    update('inputTokens', uncached + (count(u.cache_read_input_tokens) ?? 0) + (count(u.cache_creation_input_tokens) ?? 0));
                update('outputTokens', u.output_tokens);
                update('cachedTokens', u.cache_read_input_tokens);
            }
            else {
                const u = object(data.usageMetadata);
                update('inputTokens', u.promptTokenCount);
                update('outputTokens', u.candidatesTokenCount);
                update('cachedTokens', u.cachedContentTokenCount);
            }
        },
        finish(result) {
            if (finished)
                return;
            finished = true;
            active = Math.max(0, active - 1);
            if (requestEpoch !== epoch)
                return;
            const status = count(result.status);
            requests.unshift({
                id: (0, node_crypto_1.randomUUID)(),
                timestamp,
                model: label(result.model ?? input.model),
                provider: label(result.provider ?? input.provider),
                stream: input.stream,
                kind: input.kind || 'request',
                outcome: result.outcome,
                ...(status !== undefined && status >= 100 && status <= 599 ? { status } : {}),
                latencyMs: Math.max(0, Date.now() - timestamp),
                ...usage,
            });
            requests.length = Math.min(requests.length, MAX_REQUESTS);
        },
    };
}
function getDiagnostics() {
    const recentModels = getRecentModelNames();
    const total = (key) => requests.reduce((sum, r) => sum + (r[key] ?? 0), 0);
    return {
        success: true,
        startedAt,
        active,
        capacity: MAX_REQUESTS,
        summary: {
            requests: requests.length,
            succeeded: requests.filter((r) => r.outcome === 'succeeded').length,
            failed: requests.filter((r) => r.outcome === 'failed').length,
            cancelled: requests.filter((r) => r.outcome === 'cancelled').length,
            measuredRequests: requests.filter((r) => r.inputTokens !== undefined || r.outputTokens !== undefined).length,
            measuredInputRequests: requests.filter((r) => r.inputTokens !== undefined).length,
            measuredOutputRequests: requests.filter((r) => r.outputTokens !== undefined).length,
            measuredCachedRequests: requests.filter((r) => r.cachedTokens !== undefined).length,
            inputTokens: total('inputTokens'),
            outputTokens: total('outputTokens'),
            cachedTokens: total('cachedTokens'),
        },
        recentModels,
        providerLimits: Object.fromEntries(providerLimits.entries()),
        requests: requests.map((r) => ({ ...r })),
    };
}
function getRecentModelNames() {
    return [
        ...new Set(requests.filter((r) => r.outcome === 'succeeded' && r.kind === 'request').map((r) => r.model)),
    ].slice(0, 5);
}
function clearDiagnostics() {
    epoch += 1;
    requests.length = 0;
    providerLimits.clear();
    startedAt = Date.now();
    return { success: true };
}
//# sourceMappingURL=diagnostics.js.map