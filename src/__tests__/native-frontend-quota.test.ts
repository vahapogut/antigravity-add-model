import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { externalOrchestrationProfile, NATIVE_QUOTA_EXPRESSION, rewriteNativeQuotaContract, patchNativeQuotaBundle } from '../nativeFrontendQuota';

const model = { modelId: 'gemini-pro-orchestrator-neon' };
const profile = (planner = 1434, executor: number | undefined = 1302) => ({ plannerConfig: {
  planModel: planner, ...(executor === undefined ? {} : { planExecuteConfig: { executionModel: executor } }),
} });
const allowed = [1434, 1302];
const contract = "(function(){'use strict';var pa;var jj=iV({conversationId:ya?void 0:sa,cascadeConfig:Fb,autonomousMode:yj});var " +
  NATIVE_QUOTA_EXPRESSION + ';globalThis.result=Wke;})();';

describe('custom orchestration quota gate', () => {
  it('recognizes only explicit external planner and executor IDs, including native same-model collapse', () => {
    expect(externalOrchestrationProfile(model, profile(), allowed)).toBe(true);
    expect(externalOrchestrationProfile(model, { plannerConfig: { planModel: 1434 } }, allowed)).toBe(true);
    for (const config of [profile(1401, 1302), profile(1434, 1401), profile(1401, 1402), profile(1434, 0), {}, undefined])
      expect(externalOrchestrationProfile(model, config, allowed)).toBe(false);
    expect(externalOrchestrationProfile({ modelId: 'gemini-4-neon-high' }, profile(), allowed)).toBe(false);
    expect(externalOrchestrationProfile({ modelId: 'custom-model' }, profile(), allowed)).toBe(false);
    expect(externalOrchestrationProfile(model, profile(), [])).toBe(false);
  });
  it.each([
    { config: profile(), ids: allowed, scope: undefined, expected: true },
    { config: profile(1434, 1401), ids: allowed, scope: undefined, expected: false },
    { config: profile(1401, 1302), ids: allowed, scope: undefined, expected: false },
    { config: profile(), ids: [], scope: undefined, expected: false },
    { config: profile(), ids: allowed, scope: 'remote-agent', expected: false },
  ])('keeps the original exhausted native quota except for an explicit local external pair: %j', ({ config, ids, scope, expected }) => {
    const patched = rewriteNativeQuotaContract(contract)!;
    const originalModel = { ...model, quotaInfo: { remainingFraction: 0, resetTime: '2099-01-01' } };
    const originalQuota = JSON.stringify(originalModel);
    const context = { window: { __antigravityExternalQuotaModelsV1: ids, addEventListener() {}, removeEventListener() {} },
      F: { useMemo: (fn: () => unknown) => fn(), useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot() },
      iV: () => ({ cascadeConfig: config }), ya: false, sa: 'conversation', Fb: {}, yj: false,
      q: false, be: false, r: false, ma: originalModel, na: scope, Da: false,
      za: { useAICredits: false }, G0b: () => ({ code: 'MODEL_QUOTA_LIMIT_EXCEEDED' }), result: undefined };
    runInNewContext(patched, context);
    expect(context.result).toBe(expected);
    expect(JSON.stringify(originalModel)).toBe(originalQuota);
  });
  it('does not rewrite unknown bundles or unexpected/duplicated component contracts', () => {
    expect(patchNativeQuotaBundle(contract)).toBeUndefined();
    expect(rewriteNativeQuotaContract(contract.replace('hasQuotaOrCredits', 'unknown').replace('jj=iV', 'other=iV'))).toBeUndefined();
    expect(rewriteNativeQuotaContract(contract.replace(NATIVE_QUOTA_EXPRESSION, NATIVE_QUOTA_EXPRESSION + ';' + NATIVE_QUOTA_EXPRESSION))).toBeUndefined();
  });
});
