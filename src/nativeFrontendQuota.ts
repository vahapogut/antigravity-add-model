/** Version-bound native composer repair. Never edits quota data or renderer component instances. */
import { createHash, randomUUID } from 'node:crypto';
import * as http from 'node:http';

export const QUOTA_MODELS_KEY = '__antigravityExternalQuotaModelsV1';
export const QUOTA_MODELS_EVENT = 'antigravity-external-quota-models-changed';
const SUPPORTED_BUNDLES = new Set(['a6b3efbc4b393dcf85219a31d66e27cedc233cfc83312e1e9765db76b4fb37e8']);
export const NATIVE_QUOTA_EXPRESSION = 'Wke=(0,F.useMemo)(()=>q&&(be||r)?!0:!(ma?G0b(ma,na===void 0?za.useAICredits:Da,za.availableCredits,za.minimumCreditAmountForUsage):void 0)?.code,[q,be,r,ma,na,Da,za.useAICredits,za.availableCredits,za.minimumCreditAmountForUsage])';

/** This function is serialized into the recognized vendor bundle, with no captured bindings. */
export function externalOrchestrationProfile(model: { modelId?: string } | undefined, config: {
  plannerConfig?: { planModel?: number; planExecuteConfig?: { executionModel?: number } };
} | undefined, allowed: readonly number[]): boolean {
  if (!model?.modelId || !/^gemini-pro-orchestrator(?:-|$)/.test(model.modelId)) return false;
  const planner = config?.plannerConfig?.planModel;
  const executor = config?.plannerConfig?.planExecuteConfig?.executionModel;
  if (!Number.isSafeInteger(planner) || !allowed.includes(planner!)) return false;
  return executor === undefined || (Number.isSafeInteger(executor) && allowed.includes(executor));
}

/** Pure checked rewrite, exported for contract tests; production additionally checks the bundle digest. */
export function rewriteNativeQuotaContract(source: string): string | undefined {
  if (!source.startsWith("(function(){'use strict';var pa;") || source.split(NATIVE_QUOTA_EXPRESSION).length !== 2) return undefined;
  if (!source.includes('jj=iV({conversationId:ya?void 0:sa,cascadeConfig:Fb,autonomousMode:yj})')) return undefined;
  const helper = externalOrchestrationProfile.toString();
  const bootstrap = `function __agQuotaSnapshot(){var a=window.${QUOTA_MODELS_KEY};return Array.isArray(a)?a.join(','):''}` +
    `function __agQuotaSubscribe(f){window.addEventListener('${QUOTA_MODELS_EVENT}',f);return()=>window.removeEventListener('${QUOTA_MODELS_EVENT}',f)}` +
    `var __agExternalProfile=${helper};`;
  const patched = NATIVE_QUOTA_EXPRESSION.replace(
    ':!(ma?G0b(', ':((na===void 0&&__agExternalProfile(ma,jj.cascadeConfig,__agQuotaSnapshot().split(\',\').filter(Boolean).map(Number)))||!(ma?G0b(',
  ).replace(')?.code,[q,', ')?.code),[jj.cascadeConfig,(0,F.useSyncExternalStore)(__agQuotaSubscribe,__agQuotaSnapshot,__agQuotaSnapshot),q,');
  return source.replace('var pa;', `${bootstrap}var pa;`).replace(NATIVE_QUOTA_EXPRESSION, patched);
}

export function patchNativeQuotaBundle(source: string): string | undefined {
  if (!SUPPORTED_BUNDLES.has(createHash('sha256').update(source).digest('hex'))) return undefined;
  return rewriteNativeQuotaContract(source);
}

const assets = new Map<string, { bytes: Buffer; origin: string }>();
const pending = new Map<string, Promise<string | undefined>>();
export function nativeQuotaAsset(sourceURL: string): Promise<string | undefined> {
  const existing = pending.get(sourceURL);
  if (existing) return existing;
  const url = new URL(sourceURL);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/main.js' ||
    url.username || url.password || url.search || url.hash || !url.port) return Promise.resolve(undefined);
  const task = new Promise<string | undefined>((resolve) => {
    const req = http.get(url, { headers: { 'Accept-Encoding': 'identity' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); resolve(undefined); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) { req.destroy(); resolve(undefined); } else chunks.push(chunk);
      });
      res.on('error', () => resolve(undefined));
      res.on('aborted', () => resolve(undefined));
      res.on('end', () => {
        if (size > 32 * 1024 * 1024) return;
        const patched = patchNativeQuotaBundle(Buffer.concat(chunks).toString('utf8'));
        if (!patched) { resolve(undefined); return; }
        const id = randomUUID();
        if (assets.size >= 8) { resolve(undefined); return; }
        assets.set(id, { bytes: Buffer.from(patched), origin: url.origin });
        resolve(`/nativeFrontendQuota/${id}.js`);
      });
    });
    req.setTimeout(10_000, () => { req.destroy(); resolve(undefined); });
    req.on('error', () => resolve(undefined));
  });
  pending.set(sourceURL, task);
  void task.then((value) => { if (!value) pending.delete(sourceURL); });
  return task;
}

export function serveNativeQuotaAsset(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const match = req.url?.match(/^\/nativeFrontendQuota\/([a-f0-9-]{36})\.js$/);
  if (!match) return false;
  const asset = assets.get(match[1]);
  if (req.method !== 'GET' || !asset) { res.writeHead(404); res.end(); return true; }
  res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Length': asset.bytes.length, 'Access-Control-Allow-Origin': asset.origin });
  res.end(asset.bytes);
  return true;
}

export function clearNativeQuotaAssets(): void { assets.clear(); pending.clear(); }
