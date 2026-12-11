import { type GoogleQuotaSnapshot } from './googleAccounts';
import type { ModelEntry } from './modelStore';
export interface QuotaWindow {
    /** Fraction of the window that is still available (0..1). Never fabricated. */
    remaining?: number;
    /** Epoch milliseconds for the reset, when Google reports one. */
    resetAt?: number;
}
export type QuotaWindows = {
    fiveHour?: QuotaWindow;
    weekly?: QuotaWindow;
};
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
export type QuotaUnavailableReason = 'no-client' | 'timeout' | 'call-failed' | 'no-session' | 'no-accounts' | 'no-measurement' | 'error';
export type QuotaIndicator = {
    kind: 'native';
    fiveHour?: QuotaWindow;
    weekly?: QuotaWindow;
    measuredAt?: number;
} | {
    kind: 'pool';
    accounts: QuotaAccount[];
    fiveHour?: QuotaWindow;
    weekly?: QuotaWindow;
    measuredAt?: number;
} | {
    kind: 'external';
    fiveHour?: QuotaWindow;
    weekly?: QuotaWindow;
    measuredAt?: number;
} | {
    kind: 'unavailable';
    reason: QuotaUnavailableReason;
};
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
type NativeResult = NativeWindows | {
    reason: QuotaUnavailableReason;
};
/** Test hook: module state must not leak between fixtures. */
export declare function resetNativeQuotaCache(): void;
/** Follows googleAccounts.recordOfficialQuota: out-of-range fractions are unknown, not 100%. */
export declare function normalizeFraction(value: unknown): number | undefined;
export declare function normalizeReset(value: unknown, now?: number): number | undefined;
/**
 * Native list marker. A missing reset means "unknown", never "exhausted":
 * external models report zero remaining without a Gemini reset window.
 */
export declare function modelQuotaLevel(quota: {
    remainingFraction?: unknown;
    reset?: unknown;
} | undefined, now?: number): ModelQuotaLevel | undefined;
/** Validates the raw renderer probe and applies the marker thresholds. */
export declare function modelQuotaMarkersFromProbe(value: unknown, now?: number): ModelQuotaMarker[] | undefined;
export declare function windowsFromBuckets(buckets: {
    id?: string;
    window?: string;
    remaining?: number;
    resetAt?: number;
}[], now?: number): QuotaWindows | undefined;
export declare function normalizeNativeGroups(groups: unknown, modelName?: string, now?: number): NativeWindows | undefined;
/** Converts a stored GoogleQuotaSnapshot (ISO resets, flat or grouped buckets) to display windows. */
export declare function windowsFromSnapshot(snapshot: GoogleQuotaSnapshot, modelName?: string, now?: number): QuotaWindows | undefined;
export declare function readNativeQuota(contents: QuotaContents, modelName?: string): Promise<NativeResult>;
/**
 * Reads per-model quota markers from the renderer's native model options.
 * `undefined` means the probe failed or could not see React; an empty array
 * means every model is comfortably available.
 */
export declare function readModelQuotaMarkers(contents: QuotaContents): Promise<ModelQuotaMarker[] | undefined>;
export declare function buildQuotaIndicator(input: {
    modelName?: string;
    models: ModelEntry[];
    contents: QuotaContents;
}): Promise<QuotaIndicator>;
export {};
//# sourceMappingURL=nativeQuota.d.ts.map