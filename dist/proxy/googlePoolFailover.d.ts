import * as http from 'node:http';
import type { CustomModel } from '../proxy';
import { type NativeSubagentRouting } from './nativeSubagentResponse';
type PoolModel = Pick<CustomModel, 'name' | 'provider' | 'externalModelName' | 'googleAccounts' | 'googlePool'> & Partial<Pick<CustomModel, 'enabled' | 'apiUrl' | 'timeout' | 'retryBudgetMs'>>;
export interface PoolFailoverOptions {
    loadCustomModels: () => PoolModel[];
    forwardingHeaders: (source: http.IncomingHttpHeaders) => http.OutgoingHttpHeaders;
    trackUpstream?: (request: http.ClientRequest) => void;
    isStopping?: () => boolean;
    /** Dependency injection for local transport tests. */
    requestFn?: typeof http.request;
    timeoutMs?: number;
    log?: {
        info: (...args: unknown[]) => void;
        warn: (...args: unknown[]) => void;
    };
}
/** No global credential aggregation: only one explicitly opted-in matching model is eligible. */
export declare function resolveGoogleFailoverPool(models: PoolModel[], body: Buffer): PoolModel | undefined;
/** HTTP 400/403 require a structured, explicit Google rate-limit diagnosis. */
export declare function isGoogleQuotaFailure(status: number, body: string): boolean;
/**
 * Quota errors that may go to the native overflow model (#113): HTTP 429 or a
 * RESOURCE_EXHAUSTED status. A 403 always reaches Antigravity, since it usually
 * means a permission, project or eligibility problem that overflow would hide.
 */
export declare function isNativeOverflowFailure(status: number, body: string): boolean;
/** Retry matching native Google requests only before downstream response headers are sent. */
export declare function attemptGooglePoolFailover(req: http.IncomingMessage, res: http.ServerResponse, reqBody: Buffer, errorRes: http.IncomingMessage, errorBody: string, options: PoolFailoverOptions, nativeSubagent?: NativeSubagentRouting, cloudCodeOrigin?: string): Promise<boolean>;
export {};
//# sourceMappingURL=googlePoolFailover.d.ts.map