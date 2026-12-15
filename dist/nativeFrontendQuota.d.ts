import * as http from 'node:http';
export declare const QUOTA_MODELS_KEY = "__antigravityExternalQuotaModelsV1";
export declare const QUOTA_MODELS_EVENT = "antigravity-external-quota-models-changed";
export declare const NATIVE_QUOTA_EXPRESSION = "Wke=(0,F.useMemo)(()=>q&&(be||r)?!0:!(ma?G0b(ma,na===void 0?za.useAICredits:Da,za.availableCredits,za.minimumCreditAmountForUsage):void 0)?.code,[q,be,r,ma,na,Da,za.useAICredits,za.availableCredits,za.minimumCreditAmountForUsage])";
/** This function is serialized into the recognized vendor bundle, with no captured bindings. */
export declare function externalOrchestrationProfile(model: {
    modelId?: string;
} | undefined, config: {
    plannerConfig?: {
        planModel?: number;
        planExecuteConfig?: {
            executionModel?: number;
        };
    };
} | undefined, allowed: readonly number[]): boolean;
/** Pure checked rewrite, exported for contract tests; production additionally checks the bundle digest. */
export declare function rewriteNativeQuotaContract(source: string): string | undefined;
export declare function patchNativeQuotaBundle(source: string): string | undefined;
export declare function nativeQuotaAsset(sourceURL: string): Promise<string | undefined>;
export declare function serveNativeQuotaAsset(req: http.IncomingMessage, res: http.ServerResponse): boolean;
export declare function clearNativeQuotaAssets(): void;
//# sourceMappingURL=nativeFrontendQuota.d.ts.map