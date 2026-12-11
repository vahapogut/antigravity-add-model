/**
 * Read-only Antigravity quota for the signed-in window.
 *
 * The Cloud Code client only exists in the renderer's main world: the preload is
 * isolated, so its React expando properties are not visible. A fixed probe runs
 * there through webContents.executeJavaScript while caching, validation and pool
 * attribution stay in the main process. No credential ever leaves the renderer.
 */
import { findContextModel, type ContextModel } from './chatContext';
import { getGooglePoolStatus, quotaFamily, type GoogleQuotaBucket, type GoogleQuotaSnapshot } from './googleAccounts';
import type { ModelEntry } from './modelStore';

export interface QuotaWindow {
  /** Fraction of the window that is still available (0..1). Never fabricated. */
  remaining?: number;
  /** Epoch milliseconds for the reset, when Google reports one. */
  resetAt?: number;
}

export type QuotaWindows = { fiveHour?: QuotaWindow; weekly?: QuotaWindow };

/** Native model-list marker: yellow near the limit, red only when exhausted. */
export type ModelQuotaLevel = 'low' | 'empty';

export interface ModelQuotaMarker {
  label: string;
  level: ModelQuotaLevel;
}

export interface QuotaAccount {
  id: string;
  label?: string;
  fiveHour?: QuotaWindow;
  weekly?: QuotaWindow;
  stale: boolean;
  status: string;
}

export type QuotaUnavailableReason =
  | 'no-client'
  | 'timeout'
  | 'call-failed'
  | 'no-session'
  | 'no-accounts'
  | 'no-measurement'
  | 'error';

export type QuotaIndicator =
  | { kind: 'native'; fiveHour?: QuotaWindow; weekly?: QuotaWindow; measuredAt?: number }
  | {
      kind: 'pool';
      accounts: QuotaAccount[];
      fiveHour?: QuotaWindow;
      weekly?: QuotaWindow;
      measuredAt?: number;
    }
  | { kind: 'external'; fiveHour?: QuotaWindow; weekly?: QuotaWindow; measuredAt?: number }
  | { kind: 'unavailable'; reason: QuotaUnavailableReason };

export interface QuotaContents {
  id?: number;
  isDestroyed?(): boolean;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}

interface NativeWindows {
  fiveHour?: QuotaWindow;
  weekly?: QuotaWindow;
  measuredAt: number;
}

type NativeResult = NativeWindows | { reason: QuotaUnavailableReason };

interface ProbeBucket {
  id: string;
  window: string;
  remaining?: number;
  reset?: number | string;
}

interface ProbeGroup {
  name: string;
  buckets: ProbeBucket[];
}

const NATIVE_TTL_MS = 45_000;
const FAILURE_TTL_MS = 30_000;
const PROBE_TIMEOUT_MS = 2_500;
const cache = new Map<string, { at: number; value: NativeResult }>();
const pending = new Map<string, Promise<NativeResult>>();

/** Test hook: module state must not leak between fixtures. */
export function resetNativeQuotaCache(): void {
  cache.clear();
  pending.clear();
}

function isWindows(value: NativeResult): value is NativeWindows {
  return typeof (value as NativeWindows).measuredAt === 'number';
}

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

/** Follows googleAccounts.recordOfficialQuota: out-of-range fractions are unknown, not 100%. */
export function normalizeFraction(value: unknown): number | undefined {
  const number = numeric(value);
  return number !== undefined && number >= 0 && number <= 1 ? number : undefined;
}

export function normalizeReset(value: unknown, now = Date.now()): number | undefined {
  const number = numeric(value);
  if (number === undefined || number <= 0) return undefined;
  // Renderer timestamps arrive as seconds; stored snapshots already use ISO milliseconds.
  const milliseconds = number < 1e12 ? number * 1000 : number;
  return milliseconds > now - 60_000 && milliseconds < now + 400 * 86_400_000 ? milliseconds : undefined;
}

/**
 * Native list marker. A missing reset means "unknown", never "exhausted":
 * external models report zero remaining without a Gemini reset window.
 */
export function modelQuotaLevel(
  quota: { remainingFraction?: unknown; reset?: unknown } | undefined,
  now = Date.now(),
): ModelQuotaLevel | undefined {
  if (!quota || typeof quota !== 'object') return undefined;
  const remaining = normalizeFraction(quota.remainingFraction);
  if (remaining === undefined) return undefined;
  if (remaining > 0 && remaining < 0.2) return 'low';
  if (remaining <= 0 && normalizeReset(quota.reset, now) !== undefined) return 'empty';
  return undefined;
}

/** Validates the raw renderer probe and applies the marker thresholds. */
export function modelQuotaMarkersFromProbe(
  value: unknown,
  now = Date.now(),
): ModelQuotaMarker[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const result = value as { ok?: unknown; models?: unknown };
  if (result.ok !== true || !Array.isArray(result.models)) return undefined;
  const seen = new Set<string>();
  const markers: ModelQuotaMarker[] = [];
  for (const entry of result.models.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue;
    const model = entry as { label?: unknown; remainingFraction?: unknown; reset?: unknown };
    if (typeof model.label !== 'string') continue;
    const label = model.label.trim().slice(0, 256);
    if (!label || seen.has(label)) continue;
    const level = modelQuotaLevel({ remainingFraction: model.remainingFraction, reset: model.reset }, now);
    if (!level) continue;
    seen.add(label);
    markers.push({ label, level });
    if (markers.length >= 100) break;
  }
  return markers;
}

const isFiveHour = (bucket: { id?: string; window?: string }) =>
  /(?:^|[^0-9a-z])5\s*-?\s*h(?:our)?s?(?![a-z])|five[\s_-]?hour/i.test(`${bucket.window || ''} ${bucket.id || ''}`);
const isWeekly = (bucket: { id?: string; window?: string }) =>
  /(?:^|[^0-9a-z])week(?:ly)?(?![a-z])|semanal/i.test(`${bucket.window || ''} ${bucket.id || ''}`);

function pickWindow(
  buckets: { id?: string; window?: string; remaining?: number; resetAt?: number }[],
  match: (bucket: { id?: string; window?: string }) => boolean,
): QuotaWindow | undefined {
  const candidates = buckets
    .filter((bucket) => match(bucket) && (bucket.remaining !== undefined || bucket.resetAt !== undefined))
    .map((bucket) => ({ remaining: bucket.remaining, resetAt: bucket.resetAt }));
  if (!candidates.length) return undefined;
  // Several buckets can describe the same window; the most constrained one is the honest choice.
  return candidates.reduce((left, right) => ((left.remaining ?? 1) <= (right.remaining ?? 1) ? left : right));
}

export function windowsFromBuckets(
  buckets: { id?: string; window?: string; remaining?: number; resetAt?: number }[],
  now = Date.now(),
): QuotaWindows | undefined {
  const fiveHour = pickWindow(buckets, isFiveHour);
  const weekly = pickWindow(buckets, isWeekly);
  if (!fiveHour && !weekly) return undefined;
  return { fiveHour, weekly };
}

export function normalizeNativeGroups(
  groups: unknown,
  modelName?: string,
  now = Date.now(),
): NativeWindows | undefined {
  if (!Array.isArray(groups) || !groups.length) return undefined;
  const parsed: ProbeGroup[] = groups.slice(0, 8).flatMap((group) => {
    if (!group || typeof group !== 'object') return [];
    const entry = group as { name?: unknown; buckets?: unknown };
    const buckets = Array.isArray(entry.buckets) ? entry.buckets.slice(0, 40) : [];
    return [
      {
        name: typeof entry.name === 'string' ? entry.name : '',
        buckets: buckets.flatMap((bucket) => {
          if (!bucket || typeof bucket !== 'object') return [];
          const value = bucket as { id?: unknown; window?: unknown; remaining?: unknown; reset?: unknown };
          return [
            {
              id: typeof value.id === 'string' ? value.id : '',
              window: typeof value.window === 'string' ? value.window : '',
              remaining: normalizeFraction(value.remaining),
              reset: value.reset as number | string | undefined,
            },
          ];
        }),
      },
    ];
  });
  if (!parsed.length) return undefined;
  const windowsOf = (group: ProbeGroup) =>
    windowsFromBuckets(
      group.buckets.map((bucket) => ({
        id: bucket.id,
        window: bucket.window,
        remaining: bucket.remaining,
        resetAt: normalizeReset(bucket.reset, now),
      })),
      now,
    );
  const entries = parsed
    .map((group) => ({ family: quotaFamily(group.name), windows: windowsOf(group) }))
    .filter(
      (entry): entry is { family: 'third-party' | 'gemini' | undefined; windows: QuotaWindows } => !!entry.windows,
    );
  if (!entries.length) return undefined;
  const wanted = modelName ? quotaFamily(modelName) : undefined;
  const matching = wanted ? entries.find((entry) => entry.family === wanted) : undefined;
  // Another family's labelled group is not this model's quota. Unlabelled groups
  // remain usable because a missing family is unknown, not proof of no access.
  if (wanted && !matching && entries.some((entry) => entry.family)) return undefined;
  const chosen = matching || entries[0];
  return { ...chosen.windows, measuredAt: now };
}

/** Converts a stored GoogleQuotaSnapshot (ISO resets, flat or grouped buckets) to display windows. */
export function windowsFromSnapshot(
  snapshot: GoogleQuotaSnapshot,
  modelName?: string,
  now = Date.now(),
): QuotaWindows | undefined {
  const wanted = modelName ? quotaFamily(modelName) : undefined;
  const windowsOf = (buckets: GoogleQuotaBucket[]) =>
    windowsFromBuckets(
      buckets.map((bucket) => ({
        id: bucket.id,
        window: `${bucket.groupName || ''} ${bucket.displayName || ''}`,
        remaining: normalizeFraction(bucket.remainingFraction),
        resetAt: bucket.resetTime ? normalizeReset(Date.parse(bucket.resetTime), now) : undefined,
      })),
      now,
    );
  const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
  if (groups.length) {
    const entries = groups
      .map((group) => {
        const buckets = Array.isArray(group.buckets) ? group.buckets : [];
        return {
          family: quotaFamily(
            `${group.name || ''} ${group.displayName || ''} ${buckets
              .map((bucket) => `${bucket.id || ''} ${bucket.displayName || ''} ${bucket.groupName || ''}`)
              .join(' ')}`,
          ),
          windows: windowsOf(buckets),
        };
      })
      .filter(
        (entry): entry is { family: 'third-party' | 'gemini' | undefined; windows: QuotaWindows } => !!entry.windows,
      );
    if (entries.length) {
      const matching = wanted ? entries.find((entry) => entry.family === wanted) : undefined;
      if (matching) return matching.windows;
      if (wanted && entries.some((entry) => entry.family)) return undefined;
      return entries[0].windows;
    }
  }
  const direct = Array.isArray(snapshot.buckets) ? snapshot.buckets : [];
  return direct.length ? windowsOf(direct) : undefined;
}

/**
 * Static probe. It is serialized with Function#toString, so it must never close
 * over module scope. The renderer's own client performs authentication.
 */
function rendererQuotaProbe() {
  const fiberOf = (element: unknown): any => {
    if (!element || typeof element !== 'object') return undefined;
    const key = Object.keys(element).find(
      (name) =>
        name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$') || name === '__reactFiber',
    );
    return key ? (element as Record<string, any>)[key] : undefined;
  };
  const clientFrom = (element: unknown): any => {
    let fiber = fiberOf(element);
    for (let depth = 0; fiber && depth < 160; depth++, fiber = fiber.return) {
      const value = fiber.memoizedProps && fiber.memoizedProps.value;
      if (value && typeof value.retrieveUserQuotaSummary === 'function') return value;
    }
    return undefined;
  };
  const roots: unknown[] = [];
  for (const selector of [
    '[data-agy-context-ring]',
    '[data-testid="model-selector-trigger"]',
    '[data-testid="agent-input-box"]',
    '[role="combobox"][contenteditable="true"]',
    '.no-focus-agent-input',
    '[data-lexical-editor]',
  ]) {
    for (const node of Array.from(document.querySelectorAll(selector)).slice(0, 4)) roots.push(node);
  }
  let client: any;
  for (const root of roots) {
    client = clientFrom(root);
    if (client) break;
  }
  if (!client) {
    for (const button of Array.from(document.querySelectorAll('button')).slice(0, 400)) {
      client = clientFrom(button);
      if (client) break;
    }
  }
  if (!client) return Promise.resolve({ ok: false, reason: 'no-client' });
  let call: Promise<any>;
  try {
    call = Promise.resolve(client.retrieveUserQuotaSummary({}));
  } catch (error) {
    return Promise.resolve({ ok: false, reason: 'call-failed' });
  }
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 1800));
  return Promise.race([
    call
      .then((response: any) => {
        const groups =
          (response && response.response && response.response.groups) || (response && response.groups) || [];
        return {
          ok: true,
          groups: (Array.isArray(groups) ? groups : []).slice(0, 8).map((group: any) => ({
            name:
              typeof group.displayName === 'string'
                ? group.displayName
                : typeof group.name === 'string'
                  ? group.name
                  : '',
            buckets: (Array.isArray(group.buckets) ? group.buckets : []).slice(0, 40).map((bucket: any) => ({
              id:
                typeof bucket.bucketId === 'string' ? bucket.bucketId : typeof bucket.id === 'string' ? bucket.id : '',
              window: typeof bucket.window === 'string' ? bucket.window : '',
              remaining:
                bucket.remaining && typeof bucket.remaining.value === 'number'
                  ? bucket.remaining.value
                  : typeof bucket.remaining === 'number'
                    ? bucket.remaining
                    : undefined,
              reset:
                bucket.resetTime && typeof bucket.resetTime.seconds === 'number'
                  ? bucket.resetTime.seconds
                  : typeof bucket.resetTime === 'string'
                    ? bucket.resetTime
                    : undefined,
            })),
          })),
        };
      })
      .catch((error: unknown) => ({
        ok: false,
        reason: /401|403|unauthenticated|permission/i.test(String((error as Error)?.message || error))
          ? 'no-session'
          : 'call-failed',
      })),
    timeout,
  ]);
}

const PROBE_SCRIPT = `(${rendererQuotaProbe.toString()})()`;

/**
 * Static probe for per-model list markers. It runs in the renderer's main
 * world because only that world can see the React fiber that owns the native
 * model options. Raw values only: thresholds and validation stay in the main
 * process, and no credential or quota object leaves the renderer.
 */
function rendererModelQuotaProbe() {
  const fiberOf = (element: any): any => {
    if (!element || typeof element !== 'object') return undefined;
    const key = Object.keys(element).find(
      (name) =>
        name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$') || name === '__reactFiber',
    );
    return key ? element[key] : undefined;
  };
  const optionsFrom = (element: any): any[] | undefined => {
    let fiber = fiberOf(element);
    for (let depth = 0; fiber && depth < 160; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      const value = props && props.value;
      if (value && Array.isArray(value.modelOptions)) return value.modelOptions;
      if (props && Array.isArray(props.modelOptions)) return props.modelOptions;
    }
    return undefined;
  };
  const triggers = Array.from(document.querySelectorAll('[data-testid="model-selector-trigger"]')).slice(0, 4);
  let options: any[] | undefined;
  for (const trigger of triggers) {
    options = optionsFrom(trigger);
    if (options) break;
  }
  if (!options) return { ok: false, models: [] };
  const secondsOf = (value: any): number | undefined => {
    let seconds: number;
    if (typeof value === 'bigint' || typeof value === 'number' || typeof value === 'string') seconds = Number(value);
    else if (value && typeof value === 'object' && value.seconds !== undefined) seconds = Number(value.seconds);
    else return undefined;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  };
  const models = [];
  for (const option of options.slice(0, 200)) {
    if (!option || typeof option !== 'object') continue;
    const label =
      typeof option.label === 'string'
        ? option.label
        : typeof option.displayName === 'string'
          ? option.displayName
          : typeof option.name === 'string'
            ? option.name
            : '';
    const quota = option.quotaInfo;
    if (!label || !quota || typeof quota !== 'object') continue;
    models.push({
      label: label.slice(0, 256),
      remainingFraction: Number(quota.remainingFraction),
      reset: secondsOf(quota.resetTime),
    });
  }
  return { ok: true, models: models.slice(0, 200) };
}

const MODEL_QUOTA_PROBE = `(${rendererModelQuotaProbe.toString()})()`;

function reasonOf(value: unknown): QuotaUnavailableReason {
  const allowed: QuotaUnavailableReason[] = [
    'no-client',
    'timeout',
    'call-failed',
    'no-session',
    'no-accounts',
    'no-measurement',
    'error',
  ];
  return typeof value === 'string' && allowed.includes(value as QuotaUnavailableReason)
    ? (value as QuotaUnavailableReason)
    : 'call-failed';
}

function interpretProbe(value: unknown, modelName?: string): NativeResult {
  if (!value || typeof value !== 'object') return { reason: 'call-failed' };
  const result = value as { ok?: unknown; reason?: unknown; groups?: unknown };
  if (result.ok !== true) return { reason: reasonOf(result.reason) };
  return normalizeNativeGroups(result.groups, modelName) ?? { reason: 'no-measurement' };
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), milliseconds);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function readNativeQuota(contents: QuotaContents, modelName?: string): Promise<NativeResult> {
  if (!contents || typeof contents.executeJavaScript !== 'function') return { reason: 'no-client' };
  if (contents.isDestroyed?.()) return { reason: 'no-client' };
  const family = modelName ? quotaFamily(modelName) : undefined;
  const key = `${contents.id ?? 'window'}:${family ?? ''}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < (isWindows(cached.value) ? NATIVE_TTL_MS : FAILURE_TTL_MS)) {
    return cached.value;
  }
  const running = pending.get(key);
  if (running) return running;
  const run = (async (): Promise<NativeResult> => {
    let value: NativeResult;
    try {
      value = interpretProbe(
        await withTimeout(contents.executeJavaScript(PROBE_SCRIPT, true), PROBE_TIMEOUT_MS),
        modelName,
      );
    } catch (error) {
      const reason = error instanceof Error && error.message === 'timeout' ? 'timeout' : 'call-failed';
      value = { reason };
      console.warn('[Quota] Native quota probe failed:', reason);
    }
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 20) cache.delete(cache.keys().next().value!);
    return value;
  })().finally(() => pending.delete(key));
  pending.set(key, run);
  return run;
}

/**
 * Reads per-model quota markers from the renderer's native model options.
 * `undefined` means the probe failed or could not see React; an empty array
 * means every model is comfortably available.
 */
export async function readModelQuotaMarkers(contents: QuotaContents): Promise<ModelQuotaMarker[] | undefined> {
  if (!contents || typeof contents.executeJavaScript !== 'function' || contents.isDestroyed?.()) return undefined;
  try {
    const value = await withTimeout(contents.executeJavaScript(MODEL_QUOTA_PROBE, true), PROBE_TIMEOUT_MS);
    return modelQuotaMarkersFromProbe(value);
  } catch {
    return undefined;
  }
}

function poolIndicator(model: ModelEntry): QuotaIndicator {
  const raw = Array.isArray(model.googleAccounts) ? model.googleAccounts : [];
  const accounts = raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const account = entry as { id?: unknown; label?: unknown; email?: unknown; enabled?: unknown };
    if (typeof account.id !== 'string' || !account.id || account.enabled === false) return [];
    return [
      {
        id: account.id,
        label:
          (typeof account.label === 'string' && account.label) ||
          (typeof account.email === 'string' && account.email) ||
          undefined,
      },
    ];
  });
  if (!accounts.length) return { kind: 'unavailable', reason: 'no-accounts' };
  const states = getGooglePoolStatus();
  const modelName = model.externalModelName || model.name;
  const entries: (QuotaAccount & { measuredAt?: number })[] = accounts.map((account, index) => {
    const state = states.find((candidate) => candidate.id === account.id);
    const snapshot = state?.quota;
    const windows = snapshot ? windowsFromSnapshot(snapshot, modelName) : undefined;
    return {
      id: account.id,
      label: account.label || snapshot?.email || `Cuenta ${index + 1}`,
      fiveHour: windows?.fiveHour,
      weekly: windows?.weekly,
      stale: !state?.quotaFresh,
      status: state?.status || 'no-measurement',
      measuredAt: snapshot?.checkedAt,
    };
  });
  const measured = entries.flatMap((entry) => (entry.measuredAt ? [entry.measuredAt] : []));
  const withData = entries.filter((entry) => entry.fiveHour || entry.weekly);
  if (!withData.length) {
    return {
      kind: 'pool',
      accounts: entries.map(({ measuredAt: _measuredAt, ...entry }) => entry),
      measuredAt: measured.length ? Math.min(...measured) : undefined,
    };
  }
  const score = (entry: QuotaAccount) => Math.min(entry.fiveHour?.remaining ?? 1, entry.weekly?.remaining ?? 1);
  const worst = withData.reduce((left, right) => (score(left) <= score(right) ? left : right));
  return {
    kind: 'pool',
    accounts: entries.map(({ measuredAt: _measuredAt, ...entry }) => entry),
    fiveHour: worst.fiveHour,
    weekly: worst.weekly,
    measuredAt: measured.length ? Math.min(...measured) : undefined,
  };
}

export async function buildQuotaIndicator(input: {
  modelName?: string;
  models: ModelEntry[];
  contents: QuotaContents;
}): Promise<QuotaIndicator> {
  const model = findContextModel(input.modelName, input.models as unknown as ContextModel[]) as ModelEntry | undefined;
  if (model?.provider === 'google-cloudcode') return poolIndicator(model);
  // A configured external model never consumes the signed-in Gemini quota.
  // Returning no windows keeps the UI from presenting Google values as its own.
  if (model) return { kind: 'external' };
  const native = await readNativeQuota(input.contents, input.modelName);
  const windows = isWindows(native) ? native : undefined;
  if (!windows) return { kind: 'unavailable', reason: isWindows(native) ? 'no-measurement' : native.reason };
  return { kind: 'native', ...windows };
}
