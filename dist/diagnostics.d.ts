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
    /** Native model whose Google quota error sent this request to the overflow model (#113). */
    overflowFrom?: string;
}
export declare function beginDiagnosticRequest(input: {
    model: string;
    provider: string;
    stream: boolean;
    kind?: 'request' | 'generation-test';
    overflowFrom?: string;
}): {
    /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
    resetUsage(): void;
    observe(value: unknown, format: ApiFormat): void;
    finish(result: {
        outcome: DiagnosticOutcome;
        status?: number;
        model?: string;
        provider?: string;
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
        kind: "request" | "generation-test";
        outcome: DiagnosticOutcome;
        status?: number;
        latencyMs: number;
        inputTokens?: number;
        outputTokens?: number;
        cachedTokens?: number;
        /** Native model whose Google quota error sent this request to the overflow model (#113). */
        overflowFrom?: string;
    }[];
};
export declare function getRecentModelNames(): string[];
export declare function clearDiagnostics(): {
    success: boolean;
};
//# sourceMappingURL=diagnostics.d.ts.map