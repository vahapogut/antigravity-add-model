/**
 * Antigravity Local Proxy Server.
 * Routes requests to Google, OpenAI, Anthropic, Ollama, and custom provider endpoints.
 * Intercepts model lists to inject user-defined custom models.
 */

import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import log from 'electron-log';

// ─── Types ────────────────────────────────────────────────────────────────

export interface CustomModel {
  name: string;
  displayName: string;
  description: string;
  provider: string;
  apiKey: string;
  apiUrl: string;
  externalModelName: string;
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  _slug?: string;
  timeout?: number;
  maxRetries?: number;
  enabled?: boolean;
  nativeRoles?: import('./proxy/modelCatalog').NativeModelRole[];
  apiFormat?: import('./providers').ApiFormat;
  fallbackModels?: string[];
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Groups this entry with its siblings into one picker row that has a native Thinking effort submenu. */
  effortGroup?: import('./proxy/modelCatalog').EffortGroup;
  compactionReasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  compactionThresholdPercent?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  contextWindow?: number;
  idleTimeout?: number;
  retryBudgetMs?: number;
  circuitBreaker?: import('./proxy/circuitBreaker').CircuitBreakerOptions;
  customHeaders?: Record<string, string>;
  encryptedHeaders?: boolean;
  extraBody?: Record<string, unknown>;
  /** Extra instructions appended after Antigravity's own system instruction for this model. */
  systemPrompt?: string;
  rawUrl?: boolean;
  gateway?: boolean;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  googleProject?: string;
  googleAccounts?: import('./googleAccounts').GoogleAccount[];
  googlePool?: import('./googleAccounts').GooglePoolOptions;
  encryptedGoogleAccounts?: boolean;
}

interface GeminiRequestBody {
  [key: string]: unknown;
  model?: string;
  modelId?: string;
  model_id?: string;
  sessionId?: string;
  conversationId?: string;
  labels?: Record<string, unknown>;
  request?: GeminiRequestBody;
  systemInstruction?: { parts: { text?: string }[] };
  contents?: {
    parts?: { text?: string; functionCall?: unknown; functionResponse?: unknown; thought?: boolean }[];
    role?: string;
  }[];
  tools?: unknown[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
}

// ─── Imports ──────────────────────────────────────────────────────────────

let server: http.Server | null = null;
let proxyPort = 0;
let startingProxy: Promise<number> | null = null;
let stoppingProxy: Promise<void> | null = null;
let serviceDataDirectory: string | undefined;
const DEFAULT_SHUTDOWN_GRACE_MS = 1500;
let shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS;
let cloudCodeRouting: CloudCodeRouting | undefined;
const upstreamRequests = new Set<http.ClientRequest>();

function trackUpstream(request: http.ClientRequest): void {
  upstreamRequests.add(request);
  request.once('close', () => upstreamRequests.delete(request));
  if (stoppingProxy) request.destroy();
}

function stopUpstreams(): void {
  for (const request of upstreamRequests) request.destroy();
}

function rejectDuringShutdown(res: http.ServerResponse): boolean {
  if (!stoppingProxy) return false;
  if (!res.destroyed && !res.writableEnded) {
    res.writeHead(503, { Connection: 'close', 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Proxy is shutting down' }));
  }
  return true;
}

export interface ProxyStartOptions {
  /** Fixed loopback port for the IDE service; no automatic port fallback. */
  port?: number;
  dataDirectory?: string;
  /** Addon-owned HTTP management routes. Return true when handled. */
  handleManagement?: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;
  /** IDE service has no owned desktop LS; never reuse desktop routing/origin exceptions. */
  allowLanguageServerRouting?: boolean;
  /** Bound draining of unfinished requests on shutdown (default 1500 ms). */
  shutdownGraceMs?: number;
  /** IDE account bootstrap uses PROD, then the account's declared Cloud Code tier. */
  ideCloudCodeRouting?: boolean;
}

// Shared cross-turn state
import {
  modelToolCallIds,
  modelReasoningContent,
  activeStreamContexts,
  translatedToolCalls,
  stateTimestamps,
  startCleanupInterval,
  stopCleanupInterval,
  recordOfficialQuota,
} from './proxy/shared';

// Model configuration & capability detection
import { detectModelCapabilities, nativeCatalogCapabilities, nativeModelExperiments } from './proxy/modelUtils';
import { CloudCodeRouting } from './proxy/cloudCodeRouting';
import {
  catalogModelSlug,
  catalogDisplayNames,
  EFFORT_THINKING_LEVEL,
  effortGroupConflicts,
  withEffortGroups,
  fallbackModelDisplayName,
  localModelSlug,
  mergeCloudCodeCatalog,
  mergeAICodeOrchestratorModelRoles,
  mergeOrchestratorModelRoles,
  type OrchestratorRoleIds,
} from './proxy/modelCatalog';
import { allocateModelIdentities, ModelIdentity } from './modelIdentity';

// Custom request transport and model storage
import { runCustomModelRequest, getProxyMetrics, stopCustomRequests } from './proxy/customRequest';
import { readModelConfig, writeJsonAtomic } from './modelStore';
import { ADDON_SETTINGS_FILE, readAddonSettings, type AddonSettings } from './addonSettings';
import { beginDiagnosticRequest, type NativeRoute } from './diagnostics';
import { getRequiredProxyPort, listenProxy } from './proxy/listen';
import {
  subagentRouting,
  SubagentRoutingError,
  type SubagentModelResolver,
  type SubagentRoutingContext,
} from './proxy/subagentRouting';
import { resolveConfiguredSubagentModel } from './proxy/subagentModels';
import {
  authenticatedGoogleFileUrl,
  guardLoopbackRequest,
  languageServerModelsUrl,
  localFilePath,
} from './proxy/loopbackSecurity';
import { forwardNativeGeneration, NativeSubagentRouting } from './proxy/nativeSubagentResponse';
import {
  attemptGooglePoolFailover,
  isNativeOverflowFailure,
  resolveGoogleFailoverPool,
} from './proxy/googlePoolFailover';

let languageServerPortResolver: (() => number | undefined) | undefined;
let languageServerRoutingEnabled = false;

/** Registered by the desktop with its own live language-server port getter. */
export function setLanguageServerPortResolver(resolve: () => number | undefined): void {
  languageServerPortResolver = resolve;
}

function currentLanguageServerPort(): number | undefined {
  if (!languageServerRoutingEnabled) return undefined;
  try {
    return languageServerPortResolver?.();
  } catch {
    return undefined;
  }
}

// Dynamic imports (stays require for Electron-specific modules)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cryptoStore = require('./cryptoStore');

// ─── Model Helpers ────────────────────────────────────────────────────────

function getCustomModelsPath(): string {
  const geminiDir =
    serviceDataDirectory || path.join(require('electron').app.getPath('home'), '.gemini', 'antigravity');
  return path.join(geminiDir, 'custom_models.json');
}

let loggedModelAliases = '';

export function loadAddonSettings(): AddonSettings {
  const settings = readAddonSettings(
    fs,
    path.join(path.dirname(getCustomModelsPath()), ADDON_SETTINGS_FILE),
    (message) => log.warn(`[Proxy] ${message}`),
  );
  // Show where each alias points, so a user can tell where @review goes (#113).
  const aliases = Object.entries(settings.modelAliases)
    .map(([alias, target]) => `${alias} -> ${target}`)
    .join(', ');
  if (aliases !== loggedModelAliases) {
    loggedModelAliases = aliases;
    if (aliases) log.info(`[Proxy] Model aliases: ${aliases}`);
  }
  return settings;
}

/** Subagent selector resolver for one request, including `@` aliases from addon settings. */
function subagentResolver(customModels: CustomModel[]): SubagentModelResolver {
  const aliases = loadAddonSettings().modelAliases;
  return (selector) => resolveConfiguredSubagentModel(customModels, selector, aliases)?.name;
}

/** Attach the configured native tier map to a built-in parent's routing context. */
function withTierMap(context: SubagentRoutingContext): SubagentRoutingContext {
  const tierMap = loadAddonSettings().subagentTierMap;
  if (Object.keys(tierMap).length) context.tierMap = tierMap;
  return context;
}

let loggedNativePickerModels = '';
/** Log the native picker IDs once per change, so users can find IDs for hiddenNativeModels. */
function logNativePickerModels(upstream: unknown, customIds: ReadonlySet<string>): void {
  if (!upstream || typeof upstream !== 'object') return;
  const catalog = upstream as Record<string, unknown>;
  const sorts = Array.isArray(catalog.agentModelSorts) ? catalog.agentModelSorts : [];
  const models =
    catalog.models && typeof catalog.models === 'object' ? (catalog.models as Record<string, unknown>) : {};
  const ids = new Set<string>();
  for (const sort of sorts)
    for (const group of Array.isArray(sort?.groups) ? sort.groups : [])
      for (const id of Array.isArray(group?.modelIds) ? group.modelIds : [])
        if (typeof id === 'string' && !customIds.has(id)) ids.add(id);
  const summary = [...ids]
    .map((id) => {
      const label = (models[id] as { displayName?: unknown } | undefined)?.displayName;
      return typeof label === 'string' && label ? `${id} (${label})` : id;
    })
    .join(', ');
  if (!summary || summary === loggedNativePickerModels) return;
  loggedNativePickerModels = summary;
  log.info(`[Proxy] Native picker models: ${summary}`);
}

function modelIdentities(models: CustomModel[], upstream?: unknown): Map<string, ModelIdentity> {
  try {
    // Include disabled entries so toggling an effort variant cannot reassign another model's identity.
    const saved = readModelConfig(getCustomModelsPath()).filter(
      (model) => typeof model.name === 'string' && model.name,
    );
    const configured: CustomModel[] = [];
    const seen = new Set<string>();
    for (const model of [...saved, ...models] as CustomModel[]) {
      if (!seen.has(model.name)) {
        seen.add(model.name);
        configured.push(model);
      }
    }
    return new Map(
      allocateModelIdentities(path.dirname(getCustomModelsPath()), configured, upstream).map((identity) => [
        identity.name,
        identity,
      ]),
    );
  } catch (error) {
    log.error(
      '[Proxy] Native model identities unavailable; custom models remain accessible by their direct aliases:',
      error,
    );
    return new Map(
      models.map((model) => [model.name, { name: model.name, catalogId: catalogModelSlug(model, models) }]),
    );
  }
}

function matchCustomModel(models: CustomModel[], ...selectors: unknown[]): CustomModel | undefined {
  const identities = modelIdentities(models);
  // Named aliases remain available even when the finite native enum pool is exhausted.
  for (const selector of selectors) {
    if (typeof selector !== 'string') continue;
    const exact = models.find((model) => model.name === selector);
    if (exact) return exact;
    const named = models.find(
      (model) =>
        identities.get(model.name)?.catalogId === selector.replace(/^models\//, '') ||
        localModelSlug(model) === selector.replace(/^models\//, ''),
    );
    if (named) return named;
  }
  return models.find((model) => {
    const identity = identities.get(model.name);
    return (
      identity?.placeholderId &&
      selectors.some(
        (selector) =>
          selector === identity.placeholderId ||
          selector === `models/${identity.placeholderId}` ||
          selector === identity.placeholderValue,
      )
    );
  });
}

function customCloudCodeCatalog(upstream: unknown = {}): Record<string, unknown> {
  const models = loadCustomModels();
  const identities = modelIdentities(models, upstream);
  const labels = catalogDisplayNames(models, upstream);
  logNativePickerModels(upstream, new Set([...identities.values()].map((identity) => identity.catalogId)));
  const catalog = mergeCloudCodeCatalog(
    upstream,
    models
      .filter((model) => identities.get(model.name)?.placeholderId)
      .map((model) => {
        const identity = identities.get(model.name)!;
        const slug = identity.catalogId;
        const cap = detectModelCapabilities(model);
        const nativeCap = nativeCatalogCapabilities(model);
        const modelExperiments = nativeModelExperiments(model);
        const capabilities = getAdvertisedModelCapabilities(model);
        return {
          slug,
          mapEntry: {
            displayName: labels.get(model.name),
            ...capabilities,
            recommended: true,
            ...(model.effortGroup ? { thinkingLevel: EFFORT_THINKING_LEVEL[model.effortGroup.suffix] } : {}),
            maxTokens: nativeCap.maxTokens,
            maxOutputTokens: cap.maxOutputTokens,
            tokenizerType: 'LLAMA_WITH_SPECIAL',
            model: identity.placeholderId,
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            modelProvider: 'MODEL_PROVIDER_GOOGLE',
            // IDE 2.5.5 otherwise summarizes custom chats with its built-in M50.
            // Use its per-model checkpoint configuration so the selected custom
            // model receives the native summary request and its effort override.
            ...(modelExperiments ? { modelExperiments } : {}),
          },
          listEntry: {
            name: 'models/' + slug,
            version: '1.0',
            displayName: labels.get(model.name),
            description: model.description,
            ...capabilities,
            inputTokenLimit: cap.maxTokens,
            outputTokenLimit: cap.maxOutputTokens,
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
        };
      }),
    loadAddonSettings().hiddenNativeModels,
  );
  return withEffortGroups(
    catalog,
    models.filter((model) => identities.get(model.name)?.placeholderId),
  );
}

function getAdvertisedModelCapabilities(model: CustomModel) {
  const cap = detectModelCapabilities(model);
  const nativeGoogle =
    !model.gateway &&
    (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
  return {
    supportsImages: cap.supportsImages,
    supportsThinking: cap.isThinking,
    supportsVideo: false,
    supportedMimeTypes: {
      ...(cap.supportsImages
        ? {
            'image/png': true,
            'image/jpeg': true,
            'image/webp': true,
            'image/gif': true,
            ...(nativeGoogle ? { 'image/heic': true, 'image/heif': true } : {}),
          }
        : {}),
      'text/plain': true,
      'text/markdown': true,
      'text/html': true,
      'text/css': true,
      'text/xml': true,
      'text/csv': true,
      'application/json': true,
      'application/pdf': true,
      'application/x-javascript': true,
      'application/x-typescript': true,
      'application/x-python-code': true,
      'application/x-ipynb+json': true,
    },
  };
}

/** Configuration files whose leftover backup has already been looked at in this process. */
const checkedConfigBackups = new Set<string>();

// ─── Model Loading ────────────────────────────────────────────────────────

export function loadCustomModels(): CustomModel[] {
  const filePath = getCustomModelsPath();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { validateCustomModel } = require('./schemaValidator');

  if (!fs.existsSync(filePath)) {
    const defaultModels = {
      models: [
        {
          name: 'models/gpt-4o',
          displayName: 'GPT-4o (OpenAI via Proxy)',
          description: 'OpenAI GPT-4o model redirected through proxy',
          provider: 'openai',
          apiKey: process.env.OPENAI_API_KEY || 'YOUR_OPENAI_API_KEY',
          apiUrl: 'https://api.openai.com/v1/chat/completions',
          externalModelName: 'gpt-4o',
        },
        {
          name: 'models/claude-3-5-sonnet',
          displayName: 'Claude 3.5 Sonnet (Anthropic via Proxy)',
          description: 'Anthropic Claude 3.5 Sonnet model redirected through proxy',
          provider: 'anthropic',
          apiKey: process.env.ANTHROPIC_API_KEY || 'YOUR_ANTHROPIC_API_KEY',
          apiUrl: 'https://api.anthropic.com/v1/messages',
          externalModelName: 'claude-3-5-sonnet-latest',
        },
        {
          name: 'models/llama3',
          displayName: 'Llama 3 (Local Ollama)',
          description: 'Local Ollama Llama 3 model run on your machine',
          provider: 'ollama',
          apiUrl: 'http://localhost:11434/v1/chat/completions',
          externalModelName: 'llama3',
        },
      ],
    };
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      (defaultModels.models as CustomModel[]).forEach((m) => {
        (m as unknown as Record<string, unknown>).encrypted = false;
      });
      const encrypted = cryptoStore.encryptModels(defaultModels.models);
      fs.writeFileSync(filePath, JSON.stringify({ models: encrypted }, null, 2), 'utf-8');
    } catch (e) {
      log.error('[Proxy] Failed to write default custom_models.json', e);
    }
    return cryptoStore.decryptModels(defaultModels.models);
  }

  try {
    const models = readModelConfig(filePath) as CustomModel[];

    // Auto-migration check. The retired base64 form was saved with the encrypted flags set, so it is
    // looked for whatever those flags say.
    const unprotected = (value: unknown) =>
      typeof value === 'string' && value && value !== 'none' && !/^(enc:|fallback:|local-gcm:)/.test(value);
    const retired = (value: unknown) => typeof value === 'string' && value.startsWith('fallback:');
    const accountSecrets = (m: CustomModel) =>
      (m.googleAccounts || []).flatMap((account) => [account.accessToken, account.refreshToken, account.clientSecret]);
    const needsMigration = models.some(
      (m) =>
        (!m.encrypted && unprotected(m.apiKey)) ||
        (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(unprotected)) ||
        (!m.encryptedGoogleAccounts && accountSecrets(m).some(unprotected)) ||
        [m.apiKey, ...Object.values(m.customHeaders || {}), ...accountSecrets(m)].some(retired),
    );
    if (needsMigration) {
      log.info('[Proxy] Plaintext custom_models.json detected. Migrating to encrypted format...');
      const encryptedModels = cryptoStore.encryptModels(models);
      for (const model of encryptedModels) {
        if (retired(model.apiKey)) model.apiKey = cryptoStore.protectStoredSecret(model.apiKey);
        if (model.customHeaders && (!model.encryptedHeaders || Object.values(model.customHeaders).some(retired))) {
          model.customHeaders = Object.fromEntries(
            Object.entries(model.customHeaders).map(([name, value]) => [
              name,
              unprotected(value) || retired(value) ? cryptoStore.protectStoredSecret(value) : value,
            ]),
          );
          model.encryptedHeaders = true;
        }
        if (model.googleAccounts && (!model.encryptedGoogleAccounts || accountSecrets(model).some(retired))) {
          model.googleAccounts = model.googleAccounts.map((account) => {
            const encrypted = { ...account };
            for (const field of ['accessToken', 'refreshToken', 'clientSecret'])
              if (unprotected(encrypted[field]) || retired(encrypted[field]))
                encrypted[field] = cryptoStore.protectStoredSecret(encrypted[field]);
            return encrypted;
          });
          model.encryptedGoogleAccounts = true;
        }
      }
      try {
        writeJsonAtomic(filePath, { models: encryptedModels });
        log.info('[Proxy] Successfully migrated custom_models.json to encrypted format.');
        // Continue through validation and enabled filtering below.
      } catch (err) {
        log.error('[Proxy] Failed to write encrypted custom_models.json during migration:', err);
      }
    }
    // Earlier releases left an unencrypted copy of this file beside it.
    if (!checkedConfigBackups.has(filePath)) {
      checkedConfigBackups.add(filePath);
      cryptoStore.removePlaintextBackup(filePath);
    }

    const decrypted = cryptoStore.decryptModels(models) as CustomModel[];
    for (const model of decrypted) {
      if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(model.apiKey || '')) {
        model.enabled = false;
        log.warn('[Proxy] Skipping a model whose API key could not be decrypted');
        continue;
      }
      if (model.googleAccounts) {
        model.googleAccounts = model.googleAccounts.flatMap((account) => {
          const decryptedAccount = { ...account };
          for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const) {
            const value = decryptedAccount[field];
            if (!value) continue;
            if (model.encryptedGoogleAccounts) decryptedAccount[field] = cryptoStore.decryptString(value);
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedAccount[field] || '')) {
              log.warn('[Proxy] Skipping a Google account whose credentials could not be decrypted');
              return [];
            }
          }
          return [decryptedAccount];
        });
        model.encryptedGoogleAccounts = false;
      }
      if (model.encryptedHeaders && model.customHeaders) {
        model.customHeaders = Object.fromEntries(
          Object.entries(model.customHeaders).map(([key, value]) => {
            const decryptedHeader = cryptoStore.decryptString(value);
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedHeader || '')) {
              model.enabled = false;
              log.warn('[Proxy] Skipping a model whose custom header could not be decrypted');
            }
            return [key, decryptedHeader];
          }),
        );
        model.encryptedHeaders = false;
      }
    }

    // Validate all models
    const validModels: CustomModel[] = [];
    const seenNames = new Set<string>();
    for (let i = 0; i < decrypted.length; i++) {
      const validation = validateCustomModel(decrypted[i]) as { valid: boolean; error?: string };
      if (validation.valid) {
        if (decrypted[i].enabled !== false && !seenNames.has(decrypted[i].name)) {
          seenNames.add(decrypted[i].name);
          if (!decrypted[i].displayName || !decrypted[i].displayName.trim()) {
            decrypted[i].displayName = fallbackModelDisplayName(decrypted[i]);
          }
          validModels.push(decrypted[i]);
        }
      } else {
        log.warn(`[Proxy] Skipping invalid model at index ${i}: ${validation.error}`);
      }
    }
    for (const conflict of effortGroupConflicts(validModels)) {
      log.warn(`[Proxy] ${conflict.error}; showing these models without the effort group`);
      for (const model of validModels) if (conflict.names.includes(model.name)) delete model.effortGroup;
    }
    if (validModels.length < decrypted.length) {
      log.info(
        `[Proxy] Loaded ${validModels.length}/${decrypted.length} valid models (${decrypted.length - validModels.length} skipped)`,
      );
    }

    return validModels;
  } catch (e) {
    log.error('[Proxy] Failed to parse custom_models.json', e);
    return [];
  }
}

// ─── Google Proxy ─────────────────────────────────────────────────────────

function forwardingHeaders(source: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const headers = { ...source };
  const nominated = String(headers.connection || '')
    .split(',')
    .map((name) => name.trim().toLowerCase());
  for (const name of [
    ...nominated,
    'connection',
    'keep-alive',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'proxy-authenticate',
    'proxy-authorization',
  ]) {
    delete headers[name];
  }
  return headers;
}

function hasSubagentTool(body: GeminiRequestBody): boolean {
  return (
    body.tools?.some((group) => {
      const declarations = (group as { functionDeclarations?: { name?: string }[] })?.functionDeclarations;
      return Array.isArray(declarations) && declarations.some((tool) => tool?.name === 'invoke_subagent');
    }) ||
    body.contents?.some((content) =>
      content.parts?.some((part) => (part.functionCall as { name?: string })?.name === 'invoke_subagent'),
    ) ||
    false
  );
}

/** Forward the native model catalog and add saved models; any upstream failure lists saved models only. */
function forwardCloudCodeCatalog(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
): void {
  const parsedUrl = new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  delete fwdHeaders['accept-encoding'];

  let responded = false;
  const reply = (catalog: unknown = {}, failure?: string) => {
    if (responded || res.headersSent || res.writableEnded || res.destroyed || res.socket?.destroyed) return;
    responded = true;
    // Log the reason: otherwise a missing native list only shows up as a picker with saved models.
    if (failure) {
      log.warn(
        `[Proxy] Native model catalog unavailable from ${parsedUrl.host} (${failure}); listing saved models only.`,
      );
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(customCloudCodeCatalog(catalog)));
  };
  const googleReq = https.request(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (googleRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      googleRes.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          reply({}, 'response larger than 8 MB');
          googleReq.destroy();
          return;
        }
        chunks.push(bytes);
      });
      googleRes.on('error', () => reply({}, 'response error'));
      googleRes.on('aborted', () => reply({}, 'response aborted'));
      googleRes.on('end', () => {
        if (!googleRes.statusCode || googleRes.statusCode < 200 || googleRes.statusCode >= 300) {
          reply({}, `HTTP ${googleRes.statusCode || 'unknown'}`);
          return;
        }
        try {
          reply(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reply({}, 'unreadable response');
        }
      });
    },
  );
  // Install before headers arrive: an upstream that never sends headers still gets a bounded fallback.
  googleReq.setTimeout(30_000, () => {
    reply({}, 'timed out');
    googleReq.destroy();
  });
  googleReq.on('error', (error) => reply({}, error.message));
  trackUpstream(googleReq);

  if (body.length > 0) googleReq.write(body);
  googleReq.end();
}

function optedInOrchestratorRoleIds(): OrchestratorRoleIds {
  const models = loadCustomModels();
  // The language server polls listExperiments; without an opted-in model, skip the identity
  // allocation (a file lock and a write) and forward the response untouched.
  if (!models.some((model) => Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0)) {
    return { orchestrators: [], executors: [] };
  }
  const identities = modelIdentities(models);
  const orchestrators: string[] = [];
  const executors: string[] = [];
  const seenOrchestrators = new Set<string>();
  const seenExecutors = new Set<string>();
  for (const model of models) {
    const roles = model.nativeRoles;
    if (!Array.isArray(roles) || roles.length === 0) continue;
    const identity = identities.get(model.name);
    if (!identity?.placeholderId || !identity.catalogId) continue;
    if (roles.includes('orchestrator') && !seenOrchestrators.has(identity.catalogId)) {
      seenOrchestrators.add(identity.catalogId);
      orchestrators.push(identity.catalogId);
    }
    if (roles.includes('executor') && !seenExecutors.has(identity.catalogId)) {
      seenExecutors.add(identity.catalogId);
      executors.push(identity.catalogId);
    }
  }
  return { orchestrators, executors };
}

const AICODE_ORIGIN = 'https://aicode.googleapis.com';

/** Forward `/v1internal:listExperiments` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
function forwardCloudCodeExperiments(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
  aicodeUrl?: URL,
): void {
  const parsedUrl = aicodeUrl ?? new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  if (aicodeUrl) {
    fwdHeaders['accept-encoding'] = 'identity';
    delete fwdHeaders['if-none-match'];
    delete fwdHeaders['if-modified-since'];
  } else {
    delete fwdHeaders['accept-encoding'];
  }

  let responded = false;
  const fail = (status: number, message: string) => {
    if (responded || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    responded = true;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };

  const googleReq = https.request(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (googleRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      let overflow = false;
      googleRes.on('data', (chunk: Buffer | string) => {
        if (overflow) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          overflow = true;
          fail(502, 'Upstream experiments response exceeded 8 MB');
          googleReq.destroy();
          return;
        }
        chunks.push(bytes);
      });
      googleRes.on('error', () => fail(502, 'Upstream experiments response error'));
      googleRes.on('aborted', () => fail(502, 'Upstream experiments response aborted'));
      googleRes.on('end', () => {
        if (overflow || responded || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) {
          return;
        }
        responded = true;
        const rawBody = Buffer.concat(chunks);
        const resHeaders = forwardingHeaders(googleRes.headers);
        let outBody = rawBody;
        resHeaders['content-length'] = String(rawBody.length);
        const encoding = googleRes.headers['content-encoding'];
        const uncompressed = !encoding || String(encoding).toLowerCase() === 'identity';
        if (googleRes.statusCode && googleRes.statusCode >= 200 && googleRes.statusCode < 300 && uncompressed) {
          try {
            const parsed = JSON.parse(rawBody.toString('utf8'));
            const merged = (aicodeUrl ? mergeAICodeOrchestratorModelRoles : mergeOrchestratorModelRoles)(parsed, roleIds);
            if (merged.changed) {
              outBody = Buffer.from(JSON.stringify(merged.payload), 'utf8');
              delete resHeaders['content-encoding'];
              if (aicodeUrl) {
                delete resHeaders.etag;
                delete resHeaders['last-modified'];
                resHeaders['cache-control'] = 'no-store';
              }
              resHeaders['content-length'] = String(outBody.length);
            }
          } catch {
            /* Malformed or non-JSON upstream responses pass through unchanged. */
          }
        }
        res.writeHead(googleRes.statusCode || 502, resHeaders);
        res.end(outBody);
      });
    },
  );
  googleReq.setTimeout(30_000, () => {
    fail(502, 'Upstream experiments request timed out');
    googleReq.destroy();
  });
  googleReq.on('error', (error) => fail(502, error.message));
  trackUpstream(googleReq);

  if (body.length > 0) googleReq.write(body);
  googleReq.end();
}

function proxyToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  nativeSubagent?: NativeSubagentRouting,
  native?: NativeForwarding,
): void {
  const generation = req.url!.includes('generateContent') || req.url!.includes('streamGenerateContent');
  const cloudCode = req.url!.includes('v1internal') || req.url!.includes('daily-cloudcode');
  if (!cloudCodeRouting || !cloudCode || !generation) {
    forwardToGoogle(req, res, reqBody, nativeSubagent, undefined, native);
    return;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  void cloudCodeRouting
    .resolveForGeneration(req.headers, reqBody, controller.signal)
    .then((origin) => {
      if (!res.destroyed && !res.writableEnded) forwardToGoogle(req, res, reqBody, nativeSubagent, origin, native);
    })
    .catch(() => {
      if (res.destroyed || res.writableEnded) return;
      log.warn('[Proxy] Could not determine the native Cloud Code account route.');
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: { message: 'Could not determine the native Cloud Code account route. Please retry.' },
        }),
      );
    })
    .finally(() => res.off('close', cancel));
}

function forwardToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  nativeSubagent?: NativeSubagentRouting,
  cloudCodeOrigin?: string,
  native?: NativeForwarding,
  aicodeUrl?: URL,
): void {
  const overflow = native?.overflow;
  const isCloudCodeUrl = !aicodeUrl && (req.url!.includes('v1internal') || req.url!.includes('daily-cloudcode'));
  const targetUrl = isCloudCodeUrl
    ? cloudCodeOrigin || cloudCodeRouting?.resolve(req.headers) || 'https://daily-cloudcode-pa.googleapis.com'
    : 'https://generativelanguage.googleapis.com';
  const parsedUrl = aicodeUrl ?? new URL(req.url!, targetUrl);

  const headers = forwardingHeaders(req.headers);
  headers['host'] = parsedUrl.host;
  // Incoming request bodies have already been buffered and decoded by Node.
  // Never replay their chunked wire framing together with a content length.
  headers['content-length'] = String(reqBody.length);

  const isGeneration = req.url!.includes('generateContent') || req.url!.includes('streamGenerateContent');
  const shouldBufferAndModify = isCloudCodeUrl && !isGeneration;
  const failoverEnabled = isCloudCodeUrl && isGeneration && !!resolveGoogleFailoverPool(loadCustomModels(), reqBody);
  const overflowEnabled = isGeneration && !!overflow;
  // Record forwarded native generation requests, which use Google quota (#114).
  let route: NativeRoute = 'google';
  let overflowed = false;
  let forwardFailed = false;
  const diagnostic = isGeneration
    ? beginDiagnosticRequest({
        model: nativeModelLabel(native, parsedUrl.pathname),
        provider: 'google',
        stream: req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse'),
        kind: 'native',
      })
    : undefined;
  if (diagnostic)
    res.once('close', () => {
      // An overflow is recorded on the custom model's own entry.
      if (overflowed) return diagnostic.discard();
      const status = res.headersSent ? res.statusCode : undefined;
      diagnostic.finish({
        outcome: res.writableFinished
          ? status !== undefined && status < 400
            ? 'succeeded'
            : 'failed'
          : forwardFailed
            ? 'failed'
            : 'cancelled',
        status,
        route,
      });
    });

  if (shouldBufferAndModify) {
    delete headers['accept-encoding'];
  }
  if (nativeSubagent) headers['accept-encoding'] = 'identity';
  if (failoverEnabled || overflowEnabled) headers['accept-encoding'] = 'identity';

  const options: https.RequestOptions = {
    method: req.method,
    headers: headers as Record<string, string>,
  };

  let nativeResponse: http.IncomingMessage | undefined;
  const failForwarding = (status: number, message: string) => {
    forwardFailed = true;
    if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };
  const proxyReq = https.request(parsedUrl, options, (proxyRes) => {
    if (
      (failoverEnabled &&
        (proxyRes.statusCode === 429 || proxyRes.statusCode === 403 || proxyRes.statusCode === 400)) ||
      (overflowEnabled && (proxyRes.statusCode === 429 || proxyRes.statusCode === 400))
    ) {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let interrupted = false;
      const failErrorBody = () => {
        if (interrupted) return;
        interrupted = true;
        failForwarding(502, 'Google quota response was interrupted.');
        proxyRes.destroy();
      };
      proxyRes.once('error', failErrorBody);
      proxyRes.once('aborted', failErrorBody);
      proxyRes.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) failErrorBody();
        else chunks.push(chunk);
      });
      proxyRes.once('end', () => {
        if (interrupted) return;
        const original = Buffer.concat(chunks);
        const errorText = original.toString('utf8');
        // The pool writes its own response; if it gives up, the route is Google again below.
        if (failoverEnabled) route = 'account-pool';
        const pooled = failoverEnabled
          ? attemptGooglePoolFailover(
              req,
              res,
              reqBody,
              proxyRes,
              errorText,
              {
                loadCustomModels,
                forwardingHeaders,
                trackUpstream,
                isStopping: () => !!stoppingProxy,
                log,
              },
              nativeSubagent,
              cloudCodeOrigin || targetUrl,
            )
          : Promise.resolve(false);
        void pooled
          .then((handled) => {
            if (handled || stoppingProxy || res.destroyed || res.writableEnded) return;
            route = 'google';
            // The account pool gave up (or there is none) and nothing reached Antigravity yet.
            if (overflowEnabled && !res.headersSent && isNativeOverflowFailure(proxyRes.statusCode || 500, errorText)) {
              overflowed = true;
              if (overflow!.run()) return;
              overflowed = false;
            }
            const responseHeaders = forwardingHeaders(proxyRes.headers);
            responseHeaders['content-length'] = String(original.length);
            res.writeHead(proxyRes.statusCode || 429, responseHeaders);
            res.end(original);
          })
          .catch(() => failForwarding(502, 'Google account failover failed.'));
      });
      return;
    }
    if (nativeSubagent && isGeneration) {
      nativeResponse = proxyRes;
      const streamHint = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
      void forwardNativeGeneration(proxyRes, res, nativeSubagent, streamHint).catch((error: unknown) => {
        log.error('[Proxy] Native generation forwarding failed:', error);
        failForwarding(502, 'Native generation forwarding failed.');
      });
      return;
    }

    if (shouldBufferAndModify) {
      const responseChunks: Buffer[] = [];
      proxyRes.on('data', (chunk) => responseChunks.push(chunk));
      proxyRes.on('end', () => {
        const fullResBody = Buffer.concat(responseChunks);
        let text: string;
        const encoding = proxyRes.headers['content-encoding'];
        if (encoding === 'gzip') {
          try {
            const zlib = require('zlib');
            text = zlib.gunzipSync(fullResBody).toString('utf-8');
          } catch (e) {
            log.error('[Proxy] gunzipSync failed:', e);
            text = fullResBody.toString('utf-8');
          }
        } else {
          text = fullResBody.toString('utf-8');
        }

        log.info(
          `[Proxy] Response for ${req.url} (status: ${proxyRes.statusCode}, encoding: ${encoding}, length: ${text.length})`,
        );
        // P0-3: Response body content is NOT logged to disk. Only metadata.

        if (cloudCodeRouting && parsedUrl.pathname === '/v1internal:loadCodeAssist') {
          try {
            cloudCodeRouting.observe(req.headers, proxyRes.statusCode || 500, JSON.parse(text));
          } catch {
            /* Invalid responses must not change the account's upstream routing. */
          }
        }

        if (parsedUrl.pathname === '/v1internal:retrieveUserQuotaSummary' && proxyRes.statusCode === 200) {
          try {
            const authorization = req.headers.authorization;
            const token = typeof authorization === 'string' ? authorization.replace(/^Bearer\s+/i, '').trim() : '';
            const request = JSON.parse(reqBody.toString('utf8')) as Record<string, unknown>;
            const project = typeof request.project === 'string' ? request.project : undefined;
            if (token) {
              for (const model of loadCustomModels()) {
                if (model.provider !== 'google-cloudcode') continue;
                for (const account of model.googleAccounts || []) {
                  if (account.accessToken?.trim() !== token) continue;
                  recordOfficialQuota(JSON.parse(text), {
                    accountId: account.id,
                    clientId: account.clientId,
                    project,
                    endpoint: parsedUrl.origin,
                  });
                }
              }
            }
          } catch {
            /* Unattributed or malformed quota responses must not change saved account measurements. */
          }
        }

        const proxyHost = req.headers.host || 'localhost';
        text = text.replace(/https:(\/\/)daily-cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)generativelanguage\.googleapis\.com/g, `http:$1${proxyHost}`);

        const modifiedHeaders = forwardingHeaders(proxyRes.headers);
        delete modifiedHeaders['content-encoding'];

        const modifiedBuffer = Buffer.from(text, 'utf-8');
        modifiedHeaders['content-length'] = String(modifiedBuffer.length);

        res.writeHead(proxyRes.statusCode || 200, modifiedHeaders as Record<string, string>);
        res.end(modifiedBuffer);
      });
    } else {
      res.writeHead(proxyRes.statusCode || 200, forwardingHeaders(proxyRes.headers));
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (err) => {
    log.error('[Proxy] Google Forwarding Error:', err);
    if (nativeResponse) {
      nativeResponse.destroy(err);
      return;
    }
    failForwarding(502, 'Proxy forwarding failed: ' + err.message);
  });
  // Thinking models can remain silent for longer than a minute. This is a
  // socket inactivity limit, not a deadline for the complete generation.
  const idleTimeoutMs = isGeneration ? 600_000 : 60_000;
  proxyReq.setTimeout(idleTimeoutMs, () => {
    log.error(`[Proxy] Google proxy request timed out after ${idleTimeoutMs / 1000}s of inactivity`);
    if (nativeResponse) nativeResponse.destroy(new Error('Google API request timed out'));
    else failForwarding(504, 'Google API request timed out');
    proxyReq.destroy();
  });
  res.once('close', () => {
    if (!res.writableFinished) proxyReq.destroy();
  });
  trackUpstream(proxyReq);

  if (reqBody) {
    proxyReq.write(reqBody);
  }
  proxyReq.end();
}

// ─── File Data Resolver ────────────────────────────────────────────────────

async function resolveFileData(
  body: GeminiRequestBody,
  reqHeaders: Record<string, string | string[] | undefined>,
  downstream: http.ServerResponse,
): Promise<void> {
  const contents = body.contents;
  if (!contents) return;
  const authHeader = (reqHeaders['authorization'] || reqHeaders['Authorization'] || '') as string;
  for (const item of contents) {
    if (!item.parts) continue;
    for (let i = 0; i < item.parts.length; i++) {
      if (stoppingProxy || downstream.destroyed || downstream.writableEnded) return;
      const p = item.parts[i] as Record<string, unknown>;
      const fd = p.fileData as { mimeType?: string; fileUri?: string } | undefined;
      if (!fd?.fileUri) continue;
      // Keep image bytes/URLs intact for the wire-format translator. In particular,
      // never decode a binary image as UTF-8 or send incoming Google credentials
      // to an arbitrary image URL. Remote images must be accessible to the provider.
      if (
        (typeof fd.mimeType === 'string' && /^image\//i.test(fd.mimeType.trim())) ||
        /^data:image\//i.test(fd.fileUri)
      )
        continue;
      try {
        const uri = fd.fileUri;
        let fileContent = '';
        if (uri.startsWith('file://')) {
          // Same rule as the translators: local paths only, never a network share.
          const fp = localFilePath(new URL(uri));
          if (fs.existsSync(fp)) fileContent = fs.readFileSync(fp, 'utf-8');
        } else if (authHeader && authenticatedGoogleFileUrl(uri)) {
          fileContent = await downloadFileContent(uri, authHeader);
        }
        if (fileContent) {
          (item.parts[i] as Record<string, unknown>) = { text: '[File content]:\n\n' + fileContent };
        }
      } catch (e) {
        log.warn('[Proxy] File resolve failed:', (e as Error).message);
      }
    }
  }
}

function downloadFileContent(url: string, authHeader: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = authenticatedGoogleFileUrl(url);
    if (!u) {
      reject(new Error('Authenticated file downloads require a Google API HTTPS URL'));
      return;
    }
    const request = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Authorization: authHeader },
        timeout: 30000,
      },
      (res) => {
        res.on('error', reject);
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        let d = '';
        res.on('data', (c: Buffer) => (d += c.toString()));
        res.on('end', () => resolve(d));
      },
    );
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('File download timed out')));
    trackUpstream(request);
    request.end();
  });
}

// ─── Custom Model Request Handler ─────────────────────────────────────────

function handleCustomModelRequest(
  res: http.ServerResponse,
  model: CustomModel,
  body: GeminiRequestBody,
  isStream: boolean,
  options: { cloudEnvelope?: boolean; overflowFrom?: string; requestedModel?: string } = {},
): void {
  if (res.destroyed || res.writableEnded || rejectDuringShutdown(res)) return;
  void runCustomModelRequest(
    res,
    model,
    body as import('./proxy/requestOptions').GeminiBody,
    isStream,
    loadCustomModels(),
    options.cloudEnvelope ?? true,
    'request',
    {
      modelAliases: loadAddonSettings().modelAliases,
      overflowFrom: options.overflowFrom,
      requestedModel: options.requestedModel,
    },
  );
}

/** What the routing site knows about a native request it forwards to Google. */
interface NativeForwarding {
  /** The native model the request asked for (Diagnostics, #114). */
  model?: unknown;
  overflow?: NativeOverflow;
}

/** The native model name for Diagnostics, without parsing the request body. */
function nativeModelLabel(native: NativeForwarding | undefined, pathname: string): string {
  const named =
    typeof native?.model === 'string' && native.model ? native.model : /\/models\/([^/:]+):/.exec(pathname)?.[1];
  return named ? named.replace(/^models\//, '') : 'native model';
}

/** Sends a native generation request to the overflow model; false leaves Google's error in place. */
interface NativeOverflow {
  run(): boolean;
}

/**
 * The native overflow for one generation request, or undefined when nativeOverflowModel
 * is not set (#113). It runs only after a quota error, after the account pool gave up and
 * before any output reached Antigravity; a missing or disabled model keeps Google's error.
 */
function nativeOverflow(
  customModels: CustomModel[],
  from: unknown,
  start: (model: CustomModel, from: string) => void,
): NativeOverflow | undefined {
  const settings = loadAddonSettings();
  const selector = settings.nativeOverflowModel;
  if (!selector) return undefined;
  const native = typeof from === 'string' && from ? from.replace(/^models\//, '') : 'native model';
  return {
    run() {
      const model = resolveConfiguredSubagentModel(customModels, selector, settings.modelAliases);
      if (!model) {
        log.warn(`[Proxy] Native overflow model ${selector} is missing or disabled; returning Google's quota error.`);
        return false;
      }
      log.info(`[Proxy] Native overflow: ${native} hit a Google quota error; sending this request to ${model.name}.`);
      try {
        start(model, native);
        return true;
      } catch (error) {
        log.error('[Proxy] Native overflow failed to start:', error);
        return false;
      }
    },
  };
}

// ─── Protobuf Utilities ────────────────────────────────────────────────────

interface ProtoField {
  tag: number; // full tag (field_number << 3 | wire_type)
  wireType: number;
  fieldNum: number;
  value: number | Buffer | ProtoField[];
  start: number;
  end: number;
}

function readVarint(buf: Buffer, offset: number): { value: number; bytes: number } {
  let result = 0;
  let shift = 0;
  let bytes = 0;
  while (offset + bytes < buf.length) {
    const byte = buf[offset + bytes];
    result |= (byte & 0x7f) << shift;
    bytes++;
    if (!(byte & 0x80)) break;
    shift += 7;
  }
  return { value: result >>> 0, bytes };
}

function encodeVarint(value: number): Buffer {
  const parts: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    parts.push(b);
  } while (v !== 0);
  return Buffer.from(parts);
}

function parseProto(buf: Buffer, offset: number, end: number): ProtoField[] {
  const fields: ProtoField[] = [];
  let pos = offset;
  while (pos < end) {
    const start = pos;
    const tagVarint = readVarint(buf, pos);
    const tag = tagVarint.value;
    const wireType = tag & 0x07;
    const fieldNum = tag >>> 3;
    pos += tagVarint.bytes;

    if (wireType === 0) {
      const v = readVarint(buf, pos);
      fields.push({ tag, wireType, fieldNum, value: v.value, start, end: pos + v.bytes });
      pos += v.bytes;
    } else if (wireType === 2) {
      const lenVarint = readVarint(buf, pos);
      pos += lenVarint.bytes;
      const len = lenVarint.value;
      const children = parseProto(buf, pos, pos + len);
      const hasChildren = children.length > 0;
      fields.push({
        tag,
        wireType,
        fieldNum,
        value: hasChildren ? children : buf.subarray(pos, pos + len),
        start,
        end: pos + len,
      });
      pos += len;
    } else if (wireType === 1) {
      fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 8), start, end: pos + 8 });
      pos += 8;
    } else if (wireType === 5) {
      fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 4), start, end: pos + 4 });
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function encodeProtoBuf(fields: { tag: number; value: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const field of fields) {
    const tagBuf = encodeVarint(field.tag);
    const data = field.value;
    const lenBuf = encodeVarint(data.length);
    parts.push(tagBuf, lenBuf, data);
  }
  return Buffer.concat(parts);
}

function findModelEntryFieldTag(fields: ProtoField[]): number | null {
  const tagCounts = new Map<number, number>();
  for (const f of fields) {
    if (f.wireType === 2) {
      tagCounts.set(f.tag, (tagCounts.get(f.tag) || 0) + 1);
    }
  }
  let bestTag: number | null = null;
  let bestCount = 0;
  for (const [tag, count] of tagCounts) {
    if (count > bestCount) {
      bestCount = count;
      bestTag = tag;
    }
  }
  if (bestTag !== null && bestCount >= 2) {
    // Verify it has nested messages
    const sample = fields.find((f) => f.tag === bestTag && Array.isArray(f.value));
    if (sample) return bestTag;
  }
  return bestTag;
}

function extractFieldMapping(entry: ProtoField[]): Map<number, 'string' | 'varint' | 'bytes'> {
  const mapping = new Map<number, 'string' | 'varint' | 'bytes'>();
  for (const f of entry) {
    if (f.wireType === 2 && Buffer.isBuffer(f.value)) {
      mapping.set(f.fieldNum, 'string');
    } else if (f.wireType === 0) {
      mapping.set(f.fieldNum, 'varint');
    } else if (f.wireType === 2 && Array.isArray(f.value)) {
      mapping.set(f.fieldNum, 'bytes');
    }
  }
  return mapping;
}

function encodeModelEntryForGetModels(
  name: string,
  displayName: string,
  mapping: Map<number, 'string' | 'varint' | 'bytes'>,
): Buffer {
  const fields: { tag: number; value: Buffer }[] = [];
  for (const [fieldNum, protoType] of mapping) {
    if (protoType === 'string') {
      const tag = (fieldNum << 3) | 2;
      if (fieldNum === 1) {
        fields.push({ tag, value: Buffer.from(name, 'utf-8') });
      } else if (fieldNum === 2) {
        fields.push({ tag, value: Buffer.from(displayName, 'utf-8') });
      } else {
        fields.push({ tag, value: Buffer.alloc(0) });
      }
    } else if (protoType === 'varint') {
      const tag = (fieldNum << 3) | 0;
      fields.push({ tag, value: encodeVarint(0) });
    } else {
      const tag = (fieldNum << 3) | 2;
      fields.push({ tag, value: Buffer.alloc(0) });
    }
  }
  return encodeProtoBuf(fields);
}

// ─── GetAvailableModels Proxy Handler ───────────────────────────────────────

function handleGetAvailableModelsProxy(res: http.ServerResponse, reqBody: Buffer, lsUrl: string): void {
  const lsParsed = languageServerModelsUrl(lsUrl, currentLanguageServerPort());
  if (!lsParsed) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({ error: { message: 'URL must target the active local language server model-list endpoint' } }),
    );
    return;
  }
  const client = lsParsed.protocol === 'https:' ? https : http;

  const options: https.RequestOptions = {
    method: 'POST',
    hostname: lsParsed.hostname,
    port: lsParsed.port || (lsParsed.protocol === 'https:' ? '443' : '80'),
    path: lsParsed.pathname + lsParsed.search,
    headers: {
      'Content-Type': 'application/grpc-web+proto',
      Accept: 'application/grpc-web+proto',
      'Content-Length': String(reqBody.length),
    },
    // The app's own loopback language server uses a self-signed certificate.
    // This exception is reachable only after matching its trusted port and RPC path.
    rejectUnauthorized: false,
  };

  const lsReq = client.request(options, (lsRes) => {
    const chunks: Buffer[] = [];
    lsRes.on('data', (chunk: Buffer) => chunks.push(chunk));
    lsRes.on('end', () => {
      const responseBuf = Buffer.concat(chunks);
      const customModels = loadCustomModels();
      const identities = modelIdentities(customModels);
      let modifiedBuf = responseBuf;

      if (customModels.length > 0 && responseBuf.length > 6) {
        try {
          const flags = responseBuf[0];
          const msgLen = responseBuf.readUInt32BE(1);
          if (5 + msgLen <= responseBuf.length) {
            const msgBody = responseBuf.subarray(5, 5 + msgLen);
            const parsed = parseProto(msgBody, 0, msgBody.length);
            const modelTag = findModelEntryFieldTag(parsed);

            if (modelTag !== null) {
              const sampleEntry = parsed.find((f) => f.tag === modelTag && Array.isArray(f.value));
              if (sampleEntry && Array.isArray(sampleEntry.value)) {
                const fieldMapping = extractFieldMapping(sampleEntry.value);
                const newParts: Buffer[] = [msgBody];

                for (const m of customModels) {
                  const placeholderId = identities.get(m.name)?.placeholderId;
                  if (!placeholderId) continue;
                  const label = fallbackModelDisplayName(m);
                  const entry = encodeModelEntryForGetModels('models/' + placeholderId, label, fieldMapping);
                  const tagBuf = encodeVarint(modelTag);
                  const lenBuf = encodeVarint(entry.length);
                  newParts.push(tagBuf, lenBuf, entry);
                  log.info(`[Proxy] Injected into GetAvailableModels: ${label} => ${placeholderId}`);
                }

                const newMsgBody = Buffer.concat(newParts);
                const newHeader = Buffer.alloc(5);
                newHeader[0] = flags;
                newHeader.writeUInt32BE(newMsgBody.length, 1);
                modifiedBuf = Buffer.concat([newHeader, newMsgBody]);
              }
            }
          }
        } catch (err) {
          log.error('[Proxy] Failed to inject models into GetAvailableModels:', err);
        }
      }

      res.writeHead(lsRes.statusCode || 200, {
        'Content-Type': 'application/grpc-web+proto',
        'Content-Length': String(modifiedBuf.length),
      });
      res.end(modifiedBuf);
    });

    lsRes.on('error', (err) => {
      if (stoppingProxy || res.destroyed || res.socket?.destroyed) return;
      log.error('[Proxy] LS error for GetAvailableModels:', err.message);
      if (!res.headersSent) {
        res.writeHead(502);
        res.end();
      }
    });
  });

  lsReq.setTimeout(30_000, () => {
    log.error('[Proxy] GetAvailableModels forward timed out');
    lsReq.destroy();
    if (!res.headersSent) {
      res.writeHead(504);
      res.end();
    }
  });

  lsReq.on('error', (err) => {
    if (stoppingProxy || res.destroyed || res.socket?.destroyed) return;
    log.error('[Proxy] GetAvailableModels forward error:', err.message);
    if (!res.headersSent) {
      res.writeHead(502);
      res.end();
    }
  });

  trackUpstream(lsReq);
  lsReq.write(reqBody);
  lsReq.end();
}

// ─── Main Request Handler ─────────────────────────────────────────────────

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  let requestUrl: URL;
  try {
    req.url = (req.url || '/').replace(/^.*\/dummy_path_padding/, '');
    // Strip binary patch padding (from LS hostname replacement)
    req.url = req.url.replace(/\/v1internal\/x{7}/, '');
    // This listener routes fixed upstreams; authority-form targets must never replace them.
    if (!req.url.startsWith('/') || /^[\\/]{2}/.test(req.url)) throw new Error('Invalid target');
    requestUrl = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Invalid request target' } }));
    return;
  }

  // Health check
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/healthz')) {
    const memUsage = process.memoryUsage();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        uptime: process.uptime(),
        port: proxyPort,
        memory: {
          rssMB: Math.round(memUsage.rss / 1024 / 1024),
          heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
          heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
        },
        state: {
          activeStreamContexts: activeStreamContexts.size,
          modelToolCallIds: modelToolCallIds.size,
          translatedToolCalls: translatedToolCalls.size,
          modelReasoningContent: modelReasoningContent.size,
        },
        timestamp: new Date().toISOString(),
      }),
    );
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/metrics') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(getProxyMetrics()));
    return;
  }

  // P0-4: Enforce maximum request body size to prevent memory exhaustion DoS while
  // allowing large multimodal payloads (high-resolution images, attachments).
  const MAX_BODY_SIZE = 100 * 1024 * 1024; // 100 MB
  let bodyLength = 0;
  let bodyRejected = false;

  const bodyChunks: Buffer[] = [];
  req.on('data', (chunk) => {
    bodyLength += chunk.length;
    if (bodyLength > MAX_BODY_SIZE) {
      if (!bodyRejected) {
        bodyRejected = true;
        log.warn(`[Proxy] Request body exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit (${req.method} ${req.url})`);
        if (!res.headersSent) {
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
          res.end(
            JSON.stringify({ error: { message: `Request body too large. Maximum: ${MAX_BODY_SIZE / 1024 / 1024}MB` } }),
          );
        }
        req.destroy();
      }
      return;
    }
    bodyChunks.push(chunk);
  });
  req.on('end', () => {
    if (bodyRejected || rejectDuringShutdown(res)) return;

    const fullBody = Buffer.concat(bodyChunks);
    // Only the explicit local AICode endpoint reaches the AICode upstream.
    if (requestUrl.pathname.startsWith('/aicode/')) {
      const upstream = new URL(AICODE_ORIGIN);
      upstream.pathname = requestUrl.pathname.slice('/aicode'.length);
      upstream.search = requestUrl.search;
      if (req.method === 'GET' && upstream.pathname === '/v1alpha:fetchConfig') {
        const roleIds = optedInOrchestratorRoleIds();
        if (roleIds.orchestrators.length || roleIds.executors.length) {
          forwardCloudCodeExperiments(req, res, fullBody, AICODE_ORIGIN, roleIds, upstream);
          return;
        }
      }
      forwardToGoogle(req, res, fullBody, undefined, undefined, undefined, upstream);
      return;
    }
    const bodyStr = fullBody.toString('utf-8');

    log.info(`[Proxy] Request: ${req.method} ${req.url}`);

    // 0. Intercept GetAvailableModels (redirected from Electron webRequest)
    if (req.url!.startsWith('/GetAvailableModels')) {
      const gavParsed = new URL(req.url!, 'http://127.0.0.1');
      const lsUrl = gavParsed.searchParams.get('ls');
      if (lsUrl) {
        handleGetAvailableModelsProxy(res, fullBody, lsUrl);
        return;
      }
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing ls parameter' }));
      return;
    }

    // 1. Intercept /v1internal:fetchAvailableModels
    if (req.url!.includes('/v1internal:fetchAvailableModels')) {
      log.info('[Proxy] Intercepting fetchAvailableModels request');
      const routing = cloudCodeRouting;
      if (!routing) {
        forwardCloudCodeCatalog(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com');
        return;
      }
      // Ask Google for the catalog on the same account endpoint as generation. Without a
      // known route (for example after a proxy restart) a daily-tier account would be sent
      // to production and could lose its native models. A failed lookup keeps the old default.
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once('close', cancel);
      void routing
        .resolveForGeneration(req.headers, fullBody, controller.signal)
        .catch(() => routing.resolve(req.headers))
        .then((origin) => {
          res.off('close', cancel);
          if (!res.destroyed && !res.writableEnded) forwardCloudCodeCatalog(req, res, fullBody, origin);
        });
      return;
    }

    // 1b. Intercept /v1internal:listExperiments when at least one enabled model opts into nativeRoles
    if (req.url!.includes('/v1internal:listExperiments')) {
      const roleIds = optedInOrchestratorRoleIds();
      if (roleIds.orchestrators.length > 0 || roleIds.executors.length > 0) {
        log.info('[Proxy] Intercepting listExperiments request for opted-in Orchestrator/Executor roles');
        const routing = cloudCodeRouting;
        if (!routing) {
          forwardCloudCodeExperiments(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com', roleIds);
          return;
        }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        res.once('close', cancel);
        void routing
          .resolveForGeneration(req.headers, fullBody, controller.signal)
          .catch(() => routing.resolve(req.headers))
          .then((origin) => {
            res.off('close', cancel);
            if (!res.destroyed && !res.writableEnded) {
              forwardCloudCodeExperiments(req, res, fullBody, origin, roleIds);
            }
          });
        return;
      }
    }

    // 2. Intercept /v1beta/models or /v1/models list request
    if (req.method === 'GET' && (req.url!.endsWith('/models') || req.url!.includes('/models?'))) {
      log.info('[Proxy] Intercepting models list request');

      const targetUrl = 'https://generativelanguage.googleapis.com';
      const parsedUrl = new URL(req.url!, targetUrl);
      const mdlHeaders: Record<string, string | string[] | undefined> = {
        ...(req.headers as Record<string, string | string[] | undefined>),
      };
      mdlHeaders['host'] = 'generativelanguage.googleapis.com';
      delete mdlHeaders['connection'];
      delete mdlHeaders['accept-encoding'];

      const mdlOptions: https.RequestOptions = { method: 'GET', headers: mdlHeaders as Record<string, string> };

      const googleReq = https.request(parsedUrl, mdlOptions, (googleRes) => {
        // P0-5: Timeout for models list forward request (30s)
        googleReq.setTimeout(30_000, () => {
          log.error('[Proxy] Models list forward request timed out');
          googleReq.destroy();
          if (!res.headersSent) {
            const customModels = loadCustomModels();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                models: customModels.map((m) => ({
                  name: m.name,
                  displayName: m.displayName,
                  description: m.description,
                  ...getAdvertisedModelCapabilities(m),
                  supportedGenerationMethods: ['generateContent'],
                })),
              }),
            );
          }
        });

        let googleBody = '';
        googleRes.on('data', (chunk) => (googleBody += chunk));
        googleRes.on('end', () => {
          try {
            const googleJson = JSON.parse(googleBody) as { models?: unknown[] };
            const customModels = loadCustomModels();

            const mappedCustom = customModels.map((m) => ({
              name: m.name,
              version: '1.0',
              displayName: m.displayName,
              description: m.description,
              ...getAdvertisedModelCapabilities(m),
              inputTokenLimit: detectModelCapabilities(m).maxTokens,
              outputTokenLimit: detectModelCapabilities(m).maxOutputTokens,
              supportedGenerationMethods: ['generateContent', 'countTokens'],
              temperature: 0.7,
              topP: 0.9,
              topK: 40,
            }));

            if (googleJson.models) {
              googleJson.models = [...mappedCustom, ...googleJson.models];
            } else {
              log.warn(
                `[Proxy] Google model list returned no models (HTTP ${googleRes.statusCode || 'unknown'}); listing saved models only.`,
              );
              googleJson.models = mappedCustom;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(googleJson));
          } catch (err) {
            log.error('[Proxy] Google list models failed, returning custom models list only:', err);
            const customModels = loadCustomModels();
            const mappedCustom = customModels.map((m) => ({
              name: m.name,
              version: '1.0',
              displayName: m.displayName,
              description: m.description,
              ...getAdvertisedModelCapabilities(m),
              inputTokenLimit: detectModelCapabilities(m).maxTokens,
              outputTokenLimit: detectModelCapabilities(m).maxOutputTokens,
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            }));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ models: mappedCustom }));
          }
        });
      });

      googleReq.on('error', (err) => {
        if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
        log.error('[Proxy] Google models list request error:', err);
        const customModels = loadCustomModels();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: customModels.map((m) => ({
              name: m.name,
              displayName: m.displayName,
              description: m.description,
              ...getAdvertisedModelCapabilities(m),
              supportedGenerationMethods: ['generateContent'],
            })),
          }),
        );
      });
      trackUpstream(googleReq);
      googleReq.end();
      return;
    }

    // 3. Intercept Cloud Code generation stream or non-stream requests
    const isCloudCodeStream =
      req.url!.includes('/v1internal:streamGenerateContent') || req.url!.includes('/v1internal:generateContent');
    if (req.method === 'POST' && isCloudCodeStream) {
      try {
        const reqJson = JSON.parse(bodyStr) as Record<string, unknown>;
        const modelName = reqJson.model;
        const modelId = reqJson.modelId ?? reqJson.model_id;
        log.info(
          `[Proxy] Cloud Code generation request model: ${modelName}, modelId: ${modelId}, url: ${req.url}, bodyKeys: ${Object.keys(reqJson).join(',')}`,
        );
        {
          const customModels = loadCustomModels();
          const resolveSubagent = subagentResolver(customModels);
          const actualGeminiBody = { ...((reqJson.request || reqJson) as GeminiRequestBody) };
          if (typeof reqJson.sessionId === 'string') actualGeminiBody.sessionId = reqJson.sessionId;
          if (typeof reqJson.conversationId === 'string') actualGeminiBody.conversationId = reqJson.conversationId;
          if (!actualGeminiBody.labels && reqJson.labels && typeof reqJson.labels === 'object')
            actualGeminiBody.labels = reqJson.labels as Record<string, unknown>;
          const requestedCustomModel = matchCustomModel(customModels, modelName, modelId);
          const prepared = subagentRouting.prepareRequest(
            actualGeminiBody,
            resolveSubagent,
            requestedCustomModel?.name,
          );
          const matchedCustomModel = prepared.modelName
            ? resolveConfiguredSubagentModel(customModels, prepared.modelName)
            : requestedCustomModel;
          if (matchedCustomModel) {
            log.info(
              `[Proxy] Intercepting Cloud Code generation for custom model: ${modelName} => ${matchedCustomModel.displayName}`,
            );
            const isStream = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
            // Resolve fileData URIs then route to translator
            resolveFileData(
              prepared.body as GeminiRequestBody,
              req.headers as Record<string, string | string[] | undefined>,
              res,
            ).then(() => {
              handleCustomModelRequest(res, matchedCustomModel, prepared.body as GeminiRequestBody, isStream, {
                requestedModel: typeof modelName === 'string' ? modelName : undefined,
              });
            });
            return;
          }
          // Restore history and expose custom subagent selectors to native parents,
          // preserving the original placement of Cloud Code envelope metadata.
          const nativeBody = {
            ...((reqJson.request || reqJson) as Record<string, unknown>),
            contents: prepared.body.contents,
            tools: prepared.body.tools,
          };
          const forwarded = reqJson.request ? { ...reqJson, request: nativeBody } : { ...reqJson, ...nativeBody };
          proxyToGoogle(
            req,
            res,
            Buffer.from(JSON.stringify(forwarded)),
            hasSubagentTool(actualGeminiBody)
              ? {
                  context: withTierMap(prepared.context),
                  resolve: resolveSubagent,
                }
              : undefined,
            {
              model: modelName,
              overflow: nativeOverflow(customModels, modelName, (model, from) => {
                const isStream = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
                resolveFileData(
                  prepared.body as GeminiRequestBody,
                  req.headers as Record<string, string | string[] | undefined>,
                  res,
                ).then(() => {
                  handleCustomModelRequest(res, model, prepared.body as GeminiRequestBody, isStream, {
                    overflowFrom: from,
                  });
                });
              }),
            },
          );
          return;
        }
      } catch (err) {
        if (err instanceof SubagentRoutingError) {
          res.writeHead(err.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: err.message } }));
          return;
        }
        log.error('[Proxy] Failed to parse Cloud Code stream body:', err);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid Cloud Code generation request body' } }));
        return;
      }
    }

    // 4. Intercept standard generateContent / streamGenerateContent request
    const generateMatch = req.url!.match(/\/(?:v1|v1beta)\/(models\/[^:]+):generateContent/);
    const streamMatch = req.url!.match(/\/(?:v1|v1beta)\/(models\/[^:]+):streamGenerateContent/);

    const isGenerate = !!generateMatch;
    const isStandardStream = !!streamMatch;

    if (req.method === 'POST' && (isGenerate || isStandardStream)) {
      let matchedModelName: string;
      try {
        matchedModelName = decodeURIComponent(isGenerate ? generateMatch![1] : streamMatch![1]);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid model URL encoding' } }));
        return;
      }
      const customModels = loadCustomModels();
      const resolveSubagent = subagentResolver(customModels);
      try {
        const geminiBody = JSON.parse(bodyStr) as GeminiRequestBody;
        const requestedCustomModel = matchCustomModel(customModels, matchedModelName);
        const prepared = subagentRouting.prepareRequest(geminiBody, resolveSubagent, requestedCustomModel?.name);
        const matchedCustomModel = prepared.modelName
          ? resolveConfiguredSubagentModel(customModels, prepared.modelName)
          : requestedCustomModel;
        if (matchedCustomModel) {
          resolveFileData(
            prepared.body as GeminiRequestBody,
            req.headers as Record<string, string | string[] | undefined>,
            res,
          ).then(() => {
            handleCustomModelRequest(res, matchedCustomModel, prepared.body as GeminiRequestBody, isStandardStream, {
              cloudEnvelope: false,
              requestedModel: matchedModelName,
            });
          });
          return;
        }
        proxyToGoogle(
          req,
          res,
          Buffer.from(JSON.stringify({ ...geminiBody, contents: prepared.body.contents, tools: prepared.body.tools })),
          hasSubagentTool(geminiBody)
            ? {
                context: withTierMap(prepared.context),
                resolve: resolveSubagent,
              }
            : undefined,
          {
            model: matchedModelName,
            overflow: nativeOverflow(customModels, matchedModelName, (model, from) => {
              resolveFileData(
                prepared.body as GeminiRequestBody,
                req.headers as Record<string, string | string[] | undefined>,
                res,
              ).then(() => {
                handleCustomModelRequest(res, model, prepared.body as GeminiRequestBody, isStandardStream, {
                  cloudEnvelope: false,
                  overflowFrom: from,
                });
              });
            }),
          },
        );
        return;
      } catch (e) {
        log.error('[Proxy] JSON parse error in request body:', e);
        res.writeHead(e instanceof SubagentRoutingError ? e.status : 400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { message: e instanceof SubagentRoutingError ? e.message : 'Invalid JSON request body' },
          }),
        );
        return;
      }
    }

    // 5. Fallback: transparent proxy to Google
    proxyToGoogle(req, res, fullBody);
  });
}

// ─── Server Start/Stop ────────────────────────────────────────────────────

export async function startProxy(options: ProxyStartOptions = {}): Promise<number> {
  if (stoppingProxy) await stoppingProxy;
  if (server?.listening && proxyPort) return proxyPort;
  if (startingProxy) return startingProxy;

  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
    throw new Error('Proxy port must be an integer between 1 and 65535');
  }
  if (
    options.shutdownGraceMs !== undefined &&
    (!Number.isInteger(options.shutdownGraceMs) || options.shutdownGraceMs < 0 || options.shutdownGraceMs > 60000)
  ) {
    throw new Error('Proxy shutdown grace must be an integer between 0 and 60000 milliseconds');
  }
  serviceDataDirectory = options.dataDirectory ? path.resolve(options.dataDirectory) : undefined;
  languageServerRoutingEnabled = options.allowLanguageServerRouting !== false;
  shutdownGraceMs = options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  cloudCodeRouting = options.ideCloudCodeRouting ? new CloudCodeRouting() : undefined;
  const requiredPort = options.port ?? getRequiredProxyPort(require('electron').app.getAppPath());
  const newServer = http.createServer((req, res) => {
    if (!guardLoopbackRequest(req, res, currentLanguageServerPort())) return;
    // Already-connected clients can pipeline another request while the listener drains.
    // Do not start new upstream work after cancellation has begun.
    if (rejectDuringShutdown(res)) return;
    if (!options.handleManagement?.(req, res)) handleRequest(req, res);
  });
  server = newServer;
  startCleanupInterval();
  startingProxy = listenProxy(newServer, requiredPort ?? 50999, requiredPort === undefined)
    .then((port) => {
      proxyPort = port;
      log.info(`[Proxy] Server listening on http://127.0.0.1:${proxyPort}`);
      return proxyPort;
    })
    .catch((error) => {
      stopCleanupInterval();
      server = null;
      proxyPort = 0;
      log.error('[Proxy] Startup failed:', error);
      throw error;
    })
    .finally(() => {
      startingProxy = null;
    });
  return startingProxy;
}

export function stopProxy(): Promise<void> {
  if (stoppingProxy) return stoppingProxy;
  stoppingProxy = (async () => {
    // A shutdown requested during startup must also close the listener once ready.
    if (startingProxy) {
      try {
        await startingProxy;
      } catch {
        // A failed start already cleared its server and cleanup interval.
      }
    }
    stopCleanupInterval();
    stopCustomRequests();
    cloudCodeRouting?.clear();
    if (server) {
      const closingServer = server;
      await new Promise<void>((resolve) => {
        // Native upstream streams and incomplete HTTP bodies are not necessarily
        // canceled by stopCustomRequests. Never let them hold application quit open.
        const timer = setTimeout(() => {
          closingServer.closeAllConnections();
          stopUpstreams();
        }, shutdownGraceMs);
        timer.unref();
        closingServer.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      log.info('[Proxy] Server stopped');
    }
    // A disconnected downstream or buffered catalogue response may leave an
    // upstream alive even after the inbound listener has finished closing.
    stopUpstreams();
    // Final native responses may create routing markers while shutdown drains.
    subagentRouting.clear();
    server = null;
    proxyPort = 0;
  })().finally(() => {
    stoppingProxy = null;
  });
  return stoppingProxy;
}

export function getProxyPort(): number {
  return proxyPort;
}
