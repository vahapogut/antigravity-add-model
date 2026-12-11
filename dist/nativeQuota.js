"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetNativeQuotaCache = resetNativeQuotaCache;
exports.normalizeFraction = normalizeFraction;
exports.normalizeReset = normalizeReset;
exports.modelQuotaLevel = modelQuotaLevel;
exports.modelQuotaMarkersFromProbe = modelQuotaMarkersFromProbe;
exports.windowsFromBuckets = windowsFromBuckets;
exports.normalizeNativeGroups = normalizeNativeGroups;
exports.windowsFromSnapshot = windowsFromSnapshot;
exports.readNativeQuota = readNativeQuota;
exports.readModelQuotaMarkers = readModelQuotaMarkers;
exports.buildQuotaIndicator = buildQuotaIndicator;
/**
 * Read-only Antigravity quota for the signed-in window.
 *
 * The Cloud Code client only exists in the renderer's main world: the preload is
 * isolated, so its React expando properties are not visible. A fixed probe runs
 * there through webContents.executeJavaScript while caching, validation and pool
 * attribution stay in the main process. No credential ever leaves the renderer.
 */
const chatContext_1 = require("./chatContext");
const googleAccounts_1 = require("./googleAccounts");
const NATIVE_TTL_MS = 45000;
const FAILURE_TTL_MS = 30000;
const PROBE_TIMEOUT_MS = 2500;
const cache = new Map();
const pending = new Map();
/** Test hook: module state must not leak between fixtures. */
function resetNativeQuotaCache() {
    cache.clear();
    pending.clear();
}
function isWindows(value) {
    return typeof value.measuredAt === 'number';
}
function numeric(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
        return Number(value);
    return undefined;
}
/** Follows googleAccounts.recordOfficialQuota: out-of-range fractions are unknown, not 100%. */
function normalizeFraction(value) {
    const number = numeric(value);
    return number !== undefined && number >= 0 && number <= 1 ? number : undefined;
}
function normalizeReset(value, now = Date.now()) {
    const number = numeric(value);
    if (number === undefined || number <= 0)
        return undefined;
    // Renderer timestamps arrive as seconds; stored snapshots already use ISO milliseconds.
    const milliseconds = number < 1e12 ? number * 1000 : number;
    return milliseconds > now - 60000 && milliseconds < now + 400 * 86400000 ? milliseconds : undefined;
}
/**
 * Native list marker. A missing reset means "unknown", never "exhausted":
 * external models report zero remaining without a Gemini reset window.
 */
function modelQuotaLevel(quota, now = Date.now()) {
    if (!quota || typeof quota !== 'object')
        return undefined;
    const remaining = normalizeFraction(quota.remainingFraction);
    if (remaining === undefined)
        return undefined;
    if (remaining > 0 && remaining < 0.2)
        return 'low';
    if (remaining <= 0 && normalizeReset(quota.reset, now) !== undefined)
        return 'empty';
    return undefined;
}
/** Validates the raw renderer probe and applies the marker thresholds. */
function modelQuotaMarkersFromProbe(value, now = Date.now()) {
    if (!value || typeof value !== 'object')
        return undefined;
    const result = value;
    if (result.ok !== true || !Array.isArray(result.models))
        return undefined;
    const seen = new Set();
    const markers = [];
    for (const entry of result.models.slice(0, 200)) {
        if (!entry || typeof entry !== 'object')
            continue;
        const model = entry;
        if (typeof model.label !== 'string')
            continue;
        const label = model.label.trim().slice(0, 256);
        if (!label || seen.has(label))
            continue;
        const level = modelQuotaLevel({ remainingFraction: model.remainingFraction, reset: model.reset }, now);
        if (!level)
            continue;
        seen.add(label);
        markers.push({ label, level });
        if (markers.length >= 100)
            break;
    }
    return markers;
}
const isFiveHour = (bucket) => /(?:^|[^0-9a-z])5\s*-?\s*h(?:our)?s?(?![a-z])|five[\s_-]?hour/i.test(`${bucket.window || ''} ${bucket.id || ''}`);
const isWeekly = (bucket) => /(?:^|[^0-9a-z])week(?:ly)?(?![a-z])|semanal/i.test(`${bucket.window || ''} ${bucket.id || ''}`);
function pickWindow(buckets, match) {
    const candidates = buckets
        .filter((bucket) => match(bucket) && (bucket.remaining !== undefined || bucket.resetAt !== undefined))
        .map((bucket) => ({ remaining: bucket.remaining, resetAt: bucket.resetAt }));
    if (!candidates.length)
        return undefined;
    // Several buckets can describe the same window; the most constrained one is the honest choice.
    return candidates.reduce((left, right) => ((left.remaining ?? 1) <= (right.remaining ?? 1) ? left : right));
}
function windowsFromBuckets(buckets, now = Date.now()) {
    const fiveHour = pickWindow(buckets, isFiveHour);
    const weekly = pickWindow(buckets, isWeekly);
    if (!fiveHour && !weekly)
        return undefined;
    return { fiveHour, weekly };
}
function normalizeNativeGroups(groups, modelName, now = Date.now()) {
    if (!Array.isArray(groups) || !groups.length)
        return undefined;
    const parsed = groups.slice(0, 8).flatMap((group) => {
        if (!group || typeof group !== 'object')
            return [];
        const entry = group;
        const buckets = Array.isArray(entry.buckets) ? entry.buckets.slice(0, 40) : [];
        return [
            {
                name: typeof entry.name === 'string' ? entry.name : '',
                buckets: buckets.flatMap((bucket) => {
                    if (!bucket || typeof bucket !== 'object')
                        return [];
                    const value = bucket;
                    return [
                        {
                            id: typeof value.id === 'string' ? value.id : '',
                            window: typeof value.window === 'string' ? value.window : '',
                            remaining: normalizeFraction(value.remaining),
                            reset: value.reset,
                        },
                    ];
                }),
            },
        ];
    });
    if (!parsed.length)
        return undefined;
    const windowsOf = (group) => windowsFromBuckets(group.buckets.map((bucket) => ({
        id: bucket.id,
        window: bucket.window,
        remaining: bucket.remaining,
        resetAt: normalizeReset(bucket.reset, now),
    })), now);
    const entries = parsed
        .map((group) => ({ family: (0, googleAccounts_1.quotaFamily)(group.name), windows: windowsOf(group) }))
        .filter((entry) => !!entry.windows);
    if (!entries.length)
        return undefined;
    const wanted = modelName ? (0, googleAccounts_1.quotaFamily)(modelName) : undefined;
    const matching = wanted ? entries.find((entry) => entry.family === wanted) : undefined;
    // Another family's labelled group is not this model's quota. Unlabelled groups
    // remain usable because a missing family is unknown, not proof of no access.
    if (wanted && !matching && entries.some((entry) => entry.family))
        return undefined;
    const chosen = matching || entries[0];
    return { ...chosen.windows, measuredAt: now };
}
/** Converts a stored GoogleQuotaSnapshot (ISO resets, flat or grouped buckets) to display windows. */
function windowsFromSnapshot(snapshot, modelName, now = Date.now()) {
    const wanted = modelName ? (0, googleAccounts_1.quotaFamily)(modelName) : undefined;
    const windowsOf = (buckets) => windowsFromBuckets(buckets.map((bucket) => ({
        id: bucket.id,
        window: `${bucket.groupName || ''} ${bucket.displayName || ''}`,
        remaining: normalizeFraction(bucket.remainingFraction),
        resetAt: bucket.resetTime ? normalizeReset(Date.parse(bucket.resetTime), now) : undefined,
    })), now);
    const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
    if (groups.length) {
        const entries = groups
            .map((group) => {
            const buckets = Array.isArray(group.buckets) ? group.buckets : [];
            return {
                family: (0, googleAccounts_1.quotaFamily)(`${group.name || ''} ${group.displayName || ''} ${buckets
                    .map((bucket) => `${bucket.id || ''} ${bucket.displayName || ''} ${bucket.groupName || ''}`)
                    .join(' ')}`),
                windows: windowsOf(buckets),
            };
        })
            .filter((entry) => !!entry.windows);
        if (entries.length) {
            const matching = wanted ? entries.find((entry) => entry.family === wanted) : undefined;
            if (matching)
                return matching.windows;
            if (wanted && entries.some((entry) => entry.family))
                return undefined;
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
    const fiberOf = (element) => {
        if (!element || typeof element !== 'object')
            return undefined;
        const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$') || name === '__reactFiber');
        return key ? element[key] : undefined;
    };
    const clientFrom = (element) => {
        let fiber = fiberOf(element);
        for (let depth = 0; fiber && depth < 160; depth++, fiber = fiber.return) {
            const value = fiber.memoizedProps && fiber.memoizedProps.value;
            if (value && typeof value.retrieveUserQuotaSummary === 'function')
                return value;
        }
        return undefined;
    };
    const roots = [];
    for (const selector of [
        '[data-agy-context-ring]',
        '[data-testid="model-selector-trigger"]',
        '[data-testid="agent-input-box"]',
        '[role="combobox"][contenteditable="true"]',
        '.no-focus-agent-input',
        '[data-lexical-editor]',
    ]) {
        for (const node of Array.from(document.querySelectorAll(selector)).slice(0, 4))
            roots.push(node);
    }
    let client;
    for (const root of roots) {
        client = clientFrom(root);
        if (client)
            break;
    }
    if (!client) {
        for (const button of Array.from(document.querySelectorAll('button')).slice(0, 400)) {
            client = clientFrom(button);
            if (client)
                break;
        }
    }
    if (!client)
        return Promise.resolve({ ok: false, reason: 'no-client' });
    let call;
    try {
        call = Promise.resolve(client.retrieveUserQuotaSummary({}));
    }
    catch (error) {
        return Promise.resolve({ ok: false, reason: 'call-failed' });
    }
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 1800));
    return Promise.race([
        call
            .then((response) => {
            const groups = (response && response.response && response.response.groups) || (response && response.groups) || [];
            return {
                ok: true,
                groups: (Array.isArray(groups) ? groups : []).slice(0, 8).map((group) => ({
                    name: typeof group.displayName === 'string'
                        ? group.displayName
                        : typeof group.name === 'string'
                            ? group.name
                            : '',
                    buckets: (Array.isArray(group.buckets) ? group.buckets : []).slice(0, 40).map((bucket) => ({
                        id: typeof bucket.bucketId === 'string' ? bucket.bucketId : typeof bucket.id === 'string' ? bucket.id : '',
                        window: typeof bucket.window === 'string' ? bucket.window : '',
                        remaining: bucket.remaining && typeof bucket.remaining.value === 'number'
                            ? bucket.remaining.value
                            : typeof bucket.remaining === 'number'
                                ? bucket.remaining
                                : undefined,
                        reset: bucket.resetTime && typeof bucket.resetTime.seconds === 'number'
                            ? bucket.resetTime.seconds
                            : typeof bucket.resetTime === 'string'
                                ? bucket.resetTime
                                : undefined,
                    })),
                })),
            };
        })
            .catch((error) => ({
            ok: false,
            reason: /401|403|unauthenticated|permission/i.test(String(error?.message || error))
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
    const fiberOf = (element) => {
        if (!element || typeof element !== 'object')
            return undefined;
        const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$') || name === '__reactFiber');
        return key ? element[key] : undefined;
    };
    const optionsFrom = (element) => {
        let fiber = fiberOf(element);
        for (let depth = 0; fiber && depth < 160; depth++, fiber = fiber.return) {
            const props = fiber.memoizedProps;
            const value = props && props.value;
            if (value && Array.isArray(value.modelOptions))
                return value.modelOptions;
            if (props && Array.isArray(props.modelOptions))
                return props.modelOptions;
        }
        return undefined;
    };
    const triggers = Array.from(document.querySelectorAll('[data-testid="model-selector-trigger"]')).slice(0, 4);
    let options;
    for (const trigger of triggers) {
        options = optionsFrom(trigger);
        if (options)
            break;
    }
    if (!options)
        return { ok: false, models: [] };
    const secondsOf = (value) => {
        let seconds;
        if (typeof value === 'bigint' || typeof value === 'number' || typeof value === 'string')
            seconds = Number(value);
        else if (value && typeof value === 'object' && value.seconds !== undefined)
            seconds = Number(value.seconds);
        else
            return undefined;
        return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
    };
    const models = [];
    for (const option of options.slice(0, 200)) {
        if (!option || typeof option !== 'object')
            continue;
        const label = typeof option.label === 'string'
            ? option.label
            : typeof option.displayName === 'string'
                ? option.displayName
                : typeof option.name === 'string'
                    ? option.name
                    : '';
        const quota = option.quotaInfo;
        if (!label || !quota || typeof quota !== 'object')
            continue;
        models.push({
            label: label.slice(0, 256),
            remainingFraction: Number(quota.remainingFraction),
            reset: secondsOf(quota.resetTime),
        });
    }
    return { ok: true, models: models.slice(0, 200) };
}
const MODEL_QUOTA_PROBE = `(${rendererModelQuotaProbe.toString()})()`;
function reasonOf(value) {
    const allowed = [
        'no-client',
        'timeout',
        'call-failed',
        'no-session',
        'no-accounts',
        'no-measurement',
        'error',
    ];
    return typeof value === 'string' && allowed.includes(value)
        ? value
        : 'call-failed';
}
function interpretProbe(value, modelName) {
    if (!value || typeof value !== 'object')
        return { reason: 'call-failed' };
    const result = value;
    if (result.ok !== true)
        return { reason: reasonOf(result.reason) };
    return normalizeNativeGroups(result.groups, modelName) ?? { reason: 'no-measurement' };
}
function withTimeout(promise, milliseconds) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), milliseconds);
        }),
    ]).finally(() => {
        if (timer)
            clearTimeout(timer);
    });
}
async function readNativeQuota(contents, modelName) {
    if (!contents || typeof contents.executeJavaScript !== 'function')
        return { reason: 'no-client' };
    if (contents.isDestroyed?.())
        return { reason: 'no-client' };
    const family = modelName ? (0, googleAccounts_1.quotaFamily)(modelName) : undefined;
    const key = `${contents.id ?? 'window'}:${family ?? ''}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < (isWindows(cached.value) ? NATIVE_TTL_MS : FAILURE_TTL_MS)) {
        return cached.value;
    }
    const running = pending.get(key);
    if (running)
        return running;
    const run = (async () => {
        let value;
        try {
            value = interpretProbe(await withTimeout(contents.executeJavaScript(PROBE_SCRIPT, true), PROBE_TIMEOUT_MS), modelName);
        }
        catch (error) {
            const reason = error instanceof Error && error.message === 'timeout' ? 'timeout' : 'call-failed';
            value = { reason };
            console.warn('[Quota] Native quota probe failed:', reason);
        }
        cache.set(key, { at: Date.now(), value });
        if (cache.size > 20)
            cache.delete(cache.keys().next().value);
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
async function readModelQuotaMarkers(contents) {
    if (!contents || typeof contents.executeJavaScript !== 'function' || contents.isDestroyed?.())
        return undefined;
    try {
        const value = await withTimeout(contents.executeJavaScript(MODEL_QUOTA_PROBE, true), PROBE_TIMEOUT_MS);
        return modelQuotaMarkersFromProbe(value);
    }
    catch {
        return undefined;
    }
}
function poolIndicator(model) {
    const raw = Array.isArray(model.googleAccounts) ? model.googleAccounts : [];
    const accounts = raw.flatMap((entry) => {
        if (!entry || typeof entry !== 'object')
            return [];
        const account = entry;
        if (typeof account.id !== 'string' || !account.id || account.enabled === false)
            return [];
        return [
            {
                id: account.id,
                label: (typeof account.label === 'string' && account.label) ||
                    (typeof account.email === 'string' && account.email) ||
                    undefined,
            },
        ];
    });
    if (!accounts.length)
        return { kind: 'unavailable', reason: 'no-accounts' };
    const states = (0, googleAccounts_1.getGooglePoolStatus)();
    const modelName = model.externalModelName || model.name;
    const entries = accounts.map((account, index) => {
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
    const score = (entry) => Math.min(entry.fiveHour?.remaining ?? 1, entry.weekly?.remaining ?? 1);
    const worst = withData.reduce((left, right) => (score(left) <= score(right) ? left : right));
    return {
        kind: 'pool',
        accounts: entries.map(({ measuredAt: _measuredAt, ...entry }) => entry),
        fiveHour: worst.fiveHour,
        weekly: worst.weekly,
        measuredAt: measured.length ? Math.min(...measured) : undefined,
    };
}
async function buildQuotaIndicator(input) {
    const model = (0, chatContext_1.findContextModel)(input.modelName, input.models);
    if (model?.provider === 'google-cloudcode')
        return poolIndicator(model);
    // A configured external model never consumes the signed-in Gemini quota.
    // Returning no windows keeps the UI from presenting Google values as its own.
    if (model)
        return { kind: 'external' };
    const native = await readNativeQuota(input.contents, input.modelName);
    const windows = isWindows(native) ? native : undefined;
    if (!windows)
        return { kind: 'unavailable', reason: isWindows(native) ? 'no-measurement' : native.reason };
    return { kind: 'native', ...windows };
}
//# sourceMappingURL=nativeQuota.js.map