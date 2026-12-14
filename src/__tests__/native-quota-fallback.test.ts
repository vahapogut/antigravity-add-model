import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { defaultFallbackSettings, eligibleFallbackModel, NativeFallbackManager, quotaResetDelay,
  type NativeFallbackContext } from '../nativeQuotaFallback';

const dirs: string[] = [];
const models = [
  { name: 'models/openrouter/@preset/deep-seek-flash', provider: 'openrouter', apiUrl: 'https://openrouter.ai/api/v1/chat/completions' },
  { name: 'glm', provider: 'openrouter', apiUrl: 'https://openrouter.ai/api/v1/chat/completions' },
  { name: 'native-pool', provider: 'google-cloudcode', apiUrl: 'https://daily-cloudcode-pa.googleapis.com' },
  { name: 'disabled', provider: 'openrouter', apiUrl: 'https://openrouter.ai', enabled: false },
];
const quota = JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', details: [
  { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'QUOTA_EXHAUSTED', metadata: { quotaResetDelay: '2h' } },
] } });
const context: NativeFallbackContext = { conversationId: 'chat-one', mode: 'single', role: 'single', originalModel: 'gemini-4-neon-medium' };
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-quota-'));
  dirs.push(directory);
  let now = 100_000;
  const manager = new NativeFallbackManager(directory, () => now);
  const settings = { ...defaultFallbackSettings(), enabled: true, singleModelName: models[0].name,
    orchestration: { plannerModelName: 'glm', executorModelName: models[0].name } };
  manager.save(settings, models);
  return { manager, settings, directory, advance: (ms: number) => { now += ms; } };
}
describe('quota continuity configuration and state', () => {
  it('identifies orchestration roles only through structured hand-off tools', () => {
    const { manager } = fixture();
    const body = { labels: { cascade_id: 'roles' }, tools: [{ functionDeclarations: [{ name: 'exit_plan_mode' }] }] };
    expect(manager.contextForRequest(body, 'official')).toMatchObject({ mode: 'orchestrator', role: 'planner' });
    expect(manager.contextForRequest({ ...body, tools: [{ functionDeclarations: [{ name: 'enter_plan_mode' }] }] }, 'official'))
      .toMatchObject({ mode: 'orchestrator', role: 'executor' });
    expect(manager.contextForRequest({ ...body, tools: [] }, 'official')).toMatchObject({ mode: 'single', role: 'single' });
    expect(manager.contextForRequest({ ...body, tools: [{ functionDeclarations: [{ name: 'exit_plan_mode' }, { name: 'enter_plan_mode' }] }] }, 'official'))
      .toBeUndefined();
    expect(manager.contextForRequest({ ...body, labels: {} }, 'official')).toBeUndefined();
    expect(manager.contextForRequest({ ...body, labels: { cascade_id: 'child', root_cascade_id: 'roles' } }, 'official'))
      .toMatchObject({ mode: 'single', role: 'subagent' });
  });
  it('starts opt-in with every reserve empty instead of preselecting a provider', () => {
    expect(defaultFallbackSettings()).toEqual({ version: 1, enabled: false, singleModelName: '',
      orchestration: { plannerModelName: '', executorModelName: '' }, recoveryPolicy: 'automatic' });
    const { manager } = fixture();
    expect(fs.readFileSync(manager.settingsFile, 'utf8')).not.toContain('apiKey');
  });
  it('rejects native quota pools, Google endpoints, disabled and missing models when saving', () => {
    const { manager, settings } = fixture();
    for (const name of ['native-pool', 'disabled', 'missing'])
      expect(() => manager.save({ ...settings, singleModelName: name }, models)).toThrow();
    expect(eligibleFallbackModel({ name: 'google', provider: 'custom', apiUrl: 'https://generativelanguage.googleapis.com' })).toBe(false);
  });
  it.each([401, 403, 429, 500, 503, 504])('does not switch on an unrelated HTTP %i', (status) => {
    expect(quotaResetDelay(status, JSON.stringify({ error: { message: 'Network, access or capacity issue' } }))).toBeUndefined();
  });
  it('distinguishes exhausted quota from a short rate limit and generic RESOURCE_EXHAUSTED', () => {
    expect(quotaResetDelay(429, quota)).toBe(7_200_000);
    expect(quotaResetDelay(429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}')).toBeUndefined();
    expect(quotaResetDelay(429, '{"error":{"message":"per minute rate limit exceeded"}}')).toBeUndefined();
    expect(quotaResetDelay(403, quota)).toBe(7_200_000);
  });
  it('activates only the affected conversation and survives restart', () => {
    const { manager, directory } = fixture();
    expect(manager.activate(context, 429, quota, models)?.name).toBe(models[0].name);
    const restarted = new NativeFallbackManager(directory, () => 101_000);
    expect(restarted.route(context, models)?.name).toBe(models[0].name);
    expect(restarted.route({ ...context, conversationId: 'another' }, models)).toBeUndefined();
  });
  it('switches the complete orchestration pair and includes native subagents', () => {
    const { manager } = fixture();
    const planner = { ...context, mode: 'orchestrator' as const, role: 'planner' as const };
    manager.activate(planner, 429, quota, models);
    expect(manager.route(planner, models)?.name).toBe('glm');
    expect(manager.route({ ...planner, role: 'executor' }, models)?.name).toBe(models[0].name);
    expect(manager.route({ ...context, conversationId: 'child', rootConversationId: 'chat-one', role: 'subagent' }, models)?.name).toBe(models[0].name);
  });
  it('allows one automatic recovery attempt, keeping concurrent requests on reserve', () => {
    const { manager, advance } = fixture();
    manager.activate(context, 429, quota, models);
    advance(7_200_001);
    expect(manager.route(context, models)).toBeUndefined();
    expect(manager.route(context, models)?.name).toBe(models[0].name);
    manager.officialSuccess(context);
    expect(manager.states()).toEqual([]);
  });
  it('stays on reserve after another quota error and respects Retry-After', () => {
    const { manager, advance } = fixture();
    manager.activate(context, 429, quota, models);
    advance(7_200_001);
    manager.route(context, models);
    manager.activate(context, 429, quota, models, '3600');
    expect(manager.route(context, models)?.name).toBe(models[0].name);
    expect(manager.states()[0].retryAt - manager.states()[0].activatedAt).toBe(7_200_001 + 3_600_000);
  });
  it('uses 30 minutes when no reset is provided without inventing a Google reset time', () => {
    expect(quotaResetDelay(429, '{"error":{"message":"individual quota exceeded"}}')).toBe(1_800_000);
  });
  it('manual policy never probes and can return a single conversation to primary', () => {
    const { manager, settings, advance } = fixture();
    manager.save({ ...settings, recoveryPolicy: 'manual' }, models);
    manager.activate(context, 429, quota, models);
    advance(90_000_000);
    expect(manager.route(context, models)?.name).toBe(models[0].name);
    manager.reset('chat-one');
    expect(manager.route(context, models)).toBeUndefined();
  });
  it('leaves the original 429 path intact when the reserve is missing or disabled', () => {
    const { manager, settings } = fixture();
    manager.activate(context, 429, quota, models);
    const withoutReserve = models.filter((model) => model.name !== models[0].name);
    expect(manager.route(context, withoutReserve)).toBeUndefined();
    expect(manager.activate({ ...context, conversationId: 'fresh' }, 429, quota, withoutReserve)).toBeUndefined();
    manager.save({ ...settings, enabled: false }, models);
    expect(manager.states()).toEqual([]);
    expect(manager.activate({ ...context, conversationId: 'disabled-config' }, 429, quota, models)).toBeUndefined();
  });
});
