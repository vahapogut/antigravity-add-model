import * as http from 'http';
import type { CustomModel } from '../proxy';
import { GeminiBody } from './requestOptions';
export declare function getProxyMetrics(): {
    circuits: {
        tracked: number;
        open: number;
        probing: number;
    };
    requests: number;
    active: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    upstreamAttempts: number;
    retries: number;
    fallbacks: number;
    circuitSkips: number;
    accountSwitches: number;
};
export declare function stopCustomRequests(): void;
export declare function buildFallbackChain(primary: CustomModel, allModels: CustomModel[]): CustomModel[];
/** The sole retry/fallback owner; nothing is retried after any model output was received. */
export declare function runCustomModelRequest(res: http.ServerResponse, primary: CustomModel, originalBody: GeminiBody, isStream: boolean, allModels: CustomModel[], cloudEnvelope?: boolean, kind?: 'request' | 'generation-test', routing?: {
    /** `@` aliases from addon settings for subagent selections. */
    modelAliases?: Readonly<Record<string, string>>;
    /** Subagent type targets from addon settings, such as `browser` (#126). */
    subagentTypeMap?: Readonly<Record<string, string>>;
    /** Native model whose quota error sent this request here (native overflow, #113). */
    overflowFrom?: string;
    /** The model the request asked for, such as a native picker ID (Diagnostics, #114). */
    requestedModel?: string;
}): Promise<void>;
//# sourceMappingURL=customRequest.d.ts.map