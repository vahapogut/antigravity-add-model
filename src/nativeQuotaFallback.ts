/** Local quota-continuity policy. Stores model references and state, never credentials or prompts. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { classifyGoogleRateLimit } from './googlePoolPolicy';

export interface FallbackModelRef {
  name: string;
  displayName?: string;
  provider?: string;
  apiUrl?: string;
  enabled?: boolean;
}
export interface NativeFallbackSettings {
  version: 1;
  enabled: boolean;
  singleModelName: string;
  orchestration: { plannerModelName: string; executorModelName: string };
  recoveryPolicy: 'automatic' | 'manual';
}
export interface NativeFallbackContext {
  conversationId: string;
  rootConversationId?: string;
  mode: 'single' | 'orchestrator';
  role: 'single' | 'planner' | 'executor' | 'subagent';
  originalModel: string;
}
export interface NativeFallbackState {
  conversationId: string;
  mode: 'single' | 'orchestrator';
  originalModel: string;
  activatedAt: number;
  retryAt: number;
}
const UNKNOWN_RESET_MS = 30 * 60_000;
const MAX_RESET_MS = 31 * 24 * 60 * 60_000;
const id = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export function eligibleFallbackModel(model: FallbackModelRef): boolean {
  if (!id(model.name) || model.enabled === false || model.provider === 'google-cloudcode') return false;
  try {
    const url = new URL(model.apiUrl || '');
    return ['http:', 'https:'].includes(url.protocol) && !/(^|\.)googleapis\.com$/i.test(url.hostname);
  } catch { return false; }
}
/** Reserves stay empty until the user chooses one; nothing is preselected. */
export function defaultFallbackSettings(): NativeFallbackSettings {
  return { version: 1, enabled: false, singleModelName: '',
    orchestration: { plannerModelName: '', executorModelName: '' }, recoveryPolicy: 'automatic' };
}
export function validateFallbackSettings(value: unknown, models: FallbackModelRef[], allowUnavailable = false): NativeFallbackSettings {
  if (!object(value) || value.version !== 1 || typeof value.enabled !== 'boolean' ||
    !['automatic', 'manual'].includes(String(value.recoveryPolicy)) || !object(value.orchestration))
    throw new Error('Invalid quota-continuity settings.');
  const names = [value.singleModelName, value.orchestration.plannerModelName, value.orchestration.executorModelName];
  for (const name of names) {
    // An empty reserve is valid: the request keeps the original Google response.
    if (name === '') continue;
    if (!id(name) || (!allowUnavailable && !models.some((model) => model.name === name && eligibleFallbackModel(model))))
      throw new Error('Choose an enabled custom model outside the Antigravity Google quota.');
  }
  return { version: 1, enabled: value.enabled, singleModelName: names[0] as string,
    orchestration: { plannerModelName: names[1] as string, executorModelName: names[2] as string },
    recoveryPolicy: value.recoveryPolicy as NativeFallbackSettings['recoveryPolicy'] };
}
export function quotaResetDelay(status: number, body: string, retryAfter?: string | string[], now = Date.now()): number | undefined {
  if (![400, 403, 429].includes(status)) return undefined;
  const result = classifyGoogleRateLimit(body, retryAfter, now);
  if (result.reason !== 'quota-exhausted') return undefined;
  return Math.max(1000, Math.min(result.retryAfterMs ?? UNKNOWN_RESET_MS, MAX_RESET_MS));
}
function readJson(filename: string): unknown {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^﻿/, '')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}
function writeJson(filename: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, filename);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
export class NativeFallbackManager {
  readonly settingsFile: string;
  readonly stateFile: string;
  private readonly probes = new Set<string>();
  constructor(readonly directory: string, private readonly now = Date.now) {
    this.settingsFile = path.join(directory, 'native_fallback.json');
    this.stateFile = path.join(directory, 'native_fallback_state.json');
  }
  /**
   * Conversation identity comes from native request labels. Planner/executor roles use the
   * structured `exit_plan_mode` and `enter_plan_mode` capabilities; prompt text is never used.
   * Ambiguous hand-off tools fail closed instead of guessing a role.
   */
  contextForRequest(body: Record<string, unknown>, originalModel: string): NativeFallbackContext | undefined {
    const labels = object(body.labels) ? body.labels : {};
    const conversationId = labels.cascade_id ?? body.conversationId;
    if (!id(conversationId)) return undefined;
    const rootConversationId = id(labels.root_cascade_id) ? labels.root_cascade_id : conversationId;
    if (rootConversationId !== conversationId)
      return { conversationId, rootConversationId, mode: 'single', role: 'subagent', originalModel };
    const tools = Array.isArray(body.tools) ? body.tools : [];
    const names = tools.flatMap((tool) => object(tool) && Array.isArray(tool.functionDeclarations)
      ? tool.functionDeclarations.filter(object).map((declaration) => declaration.name) : []);
    const planner = names.includes('exit_plan_mode');
    const executor = names.includes('enter_plan_mode');
    if (planner && executor) return undefined;
    if (!planner && !executor) return { conversationId, mode: 'single', role: 'single', originalModel };
    return { conversationId, mode: 'orchestrator', role: planner ? 'planner' : 'executor', originalModel };
  }
  settings(models: FallbackModelRef[]): NativeFallbackSettings {
    const value = readJson(this.settingsFile);
    return value === undefined ? defaultFallbackSettings() : validateFallbackSettings(value, models, true);
  }
  save(value: unknown, models: FallbackModelRef[]): NativeFallbackSettings {
    const settings = validateFallbackSettings(value, models);
    writeJson(this.settingsFile, settings);
    if (!settings.enabled) this.reset();
    return settings;
  }
  states(): NativeFallbackState[] {
    const value = readJson(this.stateFile);
    if (value === undefined) return [];
    if (!object(value) || value.version !== 1 || !Array.isArray(value.entries) || value.entries.length > 512)
      throw new Error('Invalid quota-continuity state.');
    return value.entries.map((entry: unknown) => {
      if (!object(entry) || !id(entry.conversationId) || !id(entry.originalModel) ||
        !['single', 'orchestrator'].includes(String(entry.mode)) ||
        !Number.isFinite(entry.activatedAt) || !Number.isFinite(entry.retryAt))
        throw new Error('Invalid quota-continuity state entry.');
      return { conversationId: entry.conversationId, originalModel: entry.originalModel,
        mode: entry.mode as NativeFallbackState['mode'], activatedAt: entry.activatedAt as number, retryAt: entry.retryAt as number };
    });
  }
  private key(context: NativeFallbackContext): string {
    const key = context.rootConversationId || context.conversationId;
    if (!id(key) || !id(context.originalModel)) throw new Error('Stable conversation identity is required for quota continuity.');
    return key;
  }
  /** A missing, disabled or replaced reserve is not an error: callers keep the original response. */
  private target(context: NativeFallbackContext, settings: NativeFallbackSettings, models: FallbackModelRef[]): FallbackModelRef | undefined {
    const name = context.mode === 'orchestrator' && context.role === 'planner' ? settings.orchestration.plannerModelName
      : context.mode === 'orchestrator' && context.role === 'executor' ? settings.orchestration.executorModelName
      : settings.singleModelName;
    return models.find((candidate) => candidate.name === name && eligibleFallbackModel(candidate));
  }
  route(context: NativeFallbackContext, models: FallbackModelRef[]): FallbackModelRef | undefined {
    const settings = this.settings(models);
    if (!settings.enabled) return undefined;
    const key = this.key(context);
    const state = this.states().find((entry) => entry.conversationId === key);
    if (!state) return undefined;
    if (settings.recoveryPolicy === 'automatic' && this.now() >= state.retryAt && !this.probes.has(key)) {
      this.probes.add(key);
      return undefined;
    }
    return this.target(context, settings, models);
  }
  activate(context: NativeFallbackContext, status: number, body: string, models: FallbackModelRef[], retryAfter?: string | string[]): FallbackModelRef | undefined {
    const settings = this.settings(models);
    const delay = quotaResetDelay(status, body, retryAfter, this.now());
    if (!settings.enabled || delay === undefined) return undefined;
    const key = this.key(context);
    const model = this.target(context, settings, models);
    if (!model) return undefined;
    const previous = this.states().find((entry) => entry.conversationId === key);
    const entries = this.states().filter((entry) => entry.conversationId !== key);
    entries.push({ conversationId: key, mode: context.mode, originalModel: context.originalModel,
      activatedAt: previous?.activatedAt ?? this.now(), retryAt: this.now() + delay });
    writeJson(this.stateFile, { version: 1, entries: entries.slice(-512) });
    this.probes.delete(key);
    return model;
  }
  officialSuccess(context: NativeFallbackContext): void {
    const key = this.key(context);
    if (this.probes.has(key)) this.reset(key);
  }
  officialFailure(context: NativeFallbackContext): void {
    const key = this.key(context);
    if (!this.probes.delete(key)) return;
    const entries = this.states();
    for (const entry of entries) if (entry.conversationId === key) entry.retryAt = this.now() + UNKNOWN_RESET_MS;
    writeJson(this.stateFile, { version: 1, entries });
  }
  reset(conversationId?: string): void {
    if (conversationId !== undefined && !id(conversationId)) throw new Error('Invalid conversation identifier.');
    writeJson(this.stateFile, { version: 1, entries: conversationId ? this.states().filter((state) => state.conversationId !== conversationId) : [] });
    if (conversationId) this.probes.delete(conversationId); else this.probes.clear();
  }
}
const managers = new Map<string, NativeFallbackManager>();
export function getNativeFallbackManager(directory: string): NativeFallbackManager {
  const key = path.resolve(directory);
  let manager = managers.get(key);
  if (!manager) { manager = new NativeFallbackManager(key); managers.set(key, manager); }
  return manager;
}
