/** Process-local, bounded diagnostics. No prompts, response text, URLs or credentials are retained. */
import { randomUUID } from 'node:crypto';
import type { ApiFormat } from './providers';

export type DiagnosticOutcome = 'succeeded' | 'failed' | 'cancelled';
export interface DiagnosticRequest {
  id: string;
  timestamp: number;
  model: string;
  provider: string;
  stream: boolean;
  kind: 'request' | 'generation-test';
  outcome: DiagnosticOutcome;
  status?: number;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

export interface ProviderRateLimitSnapshot {
  provider: string;
  model: string;
  status: number;
  rateLimited: boolean;
  limitRequests?: number;
  remainingRequests?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetAt?: number;
  updatedAt: number;
  requestsUsed: number;
  tokensUsed: number;
  rateLimitHits: number;
}

const MAX_REQUESTS = 200;
const requests: DiagnosticRequest[] = [];
const providerLimits = new Map<string, ProviderRateLimitSnapshot>();

function parseHeaderNumber(headers: Record<string, unknown>, names: string[]): number | undefined {
  for (const name of names) {
    const raw = headers[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

function parseResetTimestamp(headers: Record<string, unknown>, names: string[], now: number): number | undefined {
  for (const name of names) {
    const raw = headers[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string' || !value.trim()) continue;
    const text = value.trim();
    const secs = Number(text);
    if (Number.isFinite(secs) && secs >= 0) {
      return secs > 1e9 ? Math.round(secs * 1000) : now + Math.round(secs * 1000);
    }
    const durMatch = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?(?:(\d+)ms)?$/i);
    if (durMatch && (durMatch[1] || durMatch[2] || durMatch[3] || durMatch[4])) {
      const ms =
        Number(durMatch[1] || 0) * 3_600_000 +
        Number(durMatch[2] || 0) * 60_000 +
        Number(durMatch[3] || 0) * 1000 +
        Number(durMatch[4] || 0);
      if (ms > 0) return now + Math.round(ms);
    }
    const parsedDate = Date.parse(text);
    if (Number.isFinite(parsedDate) && parsedDate > now) return parsedDate;
  }
  return undefined;
}

export function recordProviderRateLimit(input: {
  provider: string;
  model: string;
  status: number;
  headers?: Record<string, unknown>;
  tokensUsed?: number;
}): void {
  const provider = label(input.provider || 'custom').toLowerCase();
  if (!provider) return;
  const now = Date.now();
  const prev = providerLimits.get(provider);
  const rawHeaders = input.headers || {};
  const headers: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawHeaders)) headers[k.toLowerCase()] = v;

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
  const resetAt = parseResetTimestamp(
    headers,
    [
      'retry-after',
      'x-ratelimit-reset-requests',
      'x-ratelimit-reset-tokens',
      'x-ratelimit-reset',
      'anthropic-ratelimit-requests-reset',
      'anthropic-ratelimit-tokens-reset',
    ],
    now,
  );
  const is429 = input.status === 429;
  const next: ProviderRateLimitSnapshot = {
    provider,
    model: label(input.model || prev?.model || ''),
    status: input.status,
    rateLimited: is429 || (remainingRequests !== undefined && remainingRequests <= 0) || (remainingTokens !== undefined && remainingTokens <= 0),
    limitRequests: limitRequests ?? prev?.limitRequests,
    remainingRequests: is429 ? 0 : (remainingRequests ?? prev?.remainingRequests),
    limitTokens: limitTokens ?? prev?.limitTokens,
    remainingTokens: is429 ? 0 : (remainingTokens ?? prev?.remainingTokens),
    resetAt: resetAt ?? (is429 ? now + 60_000 : prev?.resetAt && prev.resetAt > now ? prev.resetAt : undefined),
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
const label = (value: string) =>
  String(value)
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 160);
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function beginDiagnosticRequest(input: {
  model: string;
  provider: string;
  stream: boolean;
  kind?: 'request' | 'generation-test';
}) {
  const timestamp = Date.now();
  const requestEpoch = epoch;
  const usage: { inputTokens?: number; outputTokens?: number; cachedTokens?: number } = {};
  let finished = false;
  active += 1;
  const update = (key: keyof typeof usage, value: unknown) => {
    const measured = count(value);
    if (measured !== undefined) usage[key] = Math.max(usage[key] ?? 0, measured);
  };
  return {
    /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
    resetUsage(): void {
      if (finished) return;
      delete usage.inputTokens;
      delete usage.outputTokens;
      delete usage.cachedTokens;
    },
    observe(value: unknown, format: ApiFormat): void {
      if (finished || !value || typeof value !== 'object') return;
      const raw = object(value);
      const data = raw.response && typeof raw.response === 'object' ? object(raw.response) : raw;
      if (format === 'openai') {
        const u = object(data.usage);
        update('inputTokens', u.prompt_tokens);
        update('outputTokens', u.completion_tokens);
        update('cachedTokens', object(u.prompt_tokens_details).cached_tokens);
      } else if (format === 'responses') {
        const u = object(data.usage);
        update('inputTokens', u.input_tokens);
        update('outputTokens', u.output_tokens);
        update('cachedTokens', object(u.input_tokens_details).cached_tokens);
      } else if (format === 'anthropic') {
        const u = object(data.usage || object(data.message).usage);
        const uncached = count(u.input_tokens);
        if (uncached !== undefined)
          update(
            'inputTokens',
            uncached + (count(u.cache_read_input_tokens) ?? 0) + (count(u.cache_creation_input_tokens) ?? 0),
          );
        update('outputTokens', u.output_tokens);
        update('cachedTokens', u.cache_read_input_tokens);
      } else {
        const u = object(data.usageMetadata);
        update('inputTokens', u.promptTokenCount);
        update('outputTokens', u.candidatesTokenCount);
        update('cachedTokens', u.cachedContentTokenCount);
      }
    },
    finish(result: { outcome: DiagnosticOutcome; status?: number; model?: string; provider?: string }): void {
      if (finished) return;
      finished = true;
      active = Math.max(0, active - 1);
      if (requestEpoch !== epoch) return;
      const status = count(result.status);
      requests.unshift({
        id: randomUUID(),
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

export function getDiagnostics() {
  const recentModels = getRecentModelNames();
  const total = (key: 'inputTokens' | 'outputTokens' | 'cachedTokens') =>
    requests.reduce((sum, r) => sum + (r[key] ?? 0), 0);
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

export function getRecentModelNames(): string[] {
  return [
    ...new Set(requests.filter((r) => r.outcome === 'succeeded' && r.kind === 'request').map((r) => r.model)),
  ].slice(0, 5);
}

export function clearDiagnostics() {
  epoch += 1;
  requests.length = 0;
  providerLimits.clear();
  startedAt = Date.now();
  return { success: true };
}
