import type { ApiFormat } from './providers';
export type DiagnosticOutcome = 'succeeded' | 'failed' | 'cancelled';
/** `native`: a native request forwarded to Google, which uses Google quota (#114). */
export type DiagnosticKind = 'request' | 'generation-test' | 'native';
/** Where a forwarded native request went: the signed-in account, or the account pool. */
export type NativeRoute = 'google' | 'account-pool';
export interface DiagnosticRequest {
    id: string;
    timestamp: number;
    model: string;
    provider: string;
    stream: boolean;
    kind: DiagnosticKind;
    outcome: DiagnosticOutcome;
    status?: number;
    latencyMs: number;
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    /** Native model whose Google quota error sent this request to the overflow model (#113). */
    overflowFrom?: string;
    /** The model the request asked for, when it ran on a different (custom) model. */
    requestedModel?: string;
    /** For native requests: where the request went. */
    route?: NativeRoute;
}
export declare function beginDiagnosticRequest(input: {
    model: string;
    provider: string;
    stream: boolean;
    kind?: DiagnosticKind;
    overflowFrom?: string;
    requestedModel?: string;
}): {
    /** Drop this request without recording it, for example when another entry covers it. */
    discard(): void;
    /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
    resetUsage(): void;
    observe(value: unknown, format: ApiFormat): void;
    finish(result: {
        outcome: DiagnosticOutcome;
        status?: number;
        model?: string;
        provider?: string;
        route?: NativeRoute;
    }): void;
};
export declare function getDiagnostics(): {
    success: boolean;
    startedAt: number;
    active: number;
    capacity: number;
    summary: {
        requests: number;
        succeeded: number;
        failed: number;
        cancelled: number;
        measuredRequests: number;
        measuredInputRequests: number;
        measuredOutputRequests: number;
        measuredCachedRequests: number;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
    };
    recentModels: string[];
    requests: {
        id: string;
        timestamp: number;
        model: string;
        provider: string;
        stream: boolean;
        kind: DiagnosticKind;
        outcome: DiagnosticOutcome;
        status?: number;
        latencyMs: number;
        inputTokens?: number;
        outputTokens?: number;
        cachedTokens?: number;
        /** Native model whose Google quota error sent this request to the overflow model (#113). */
        overflowFrom?: string;
        /** The model the request asked for, when it ran on a different (custom) model. */
        requestedModel?: string;
        /** For native requests: where the request went. */
        route?: NativeRoute;
    }[];
};
export declare function getRecentModelNames(): string[];
export declare function clearDiagnostics(): {
    success: boolean;
};
//# sourceMappingURL=diagnostics.d.ts.map