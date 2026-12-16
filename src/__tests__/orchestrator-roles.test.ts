import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as zlib from 'node:zlib';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { mergeOrchestratorModelRoles } from '../proxy/modelCatalog';
import * as modelCatalog from '../proxy/modelCatalog';
import * as modelUtils from '../proxy/modelUtils';
import * as modelIdentity from '../modelIdentity';
import { validateCustomModel } from '../schemaValidator';
import { ModelStore, writeJsonAtomic } from '../modelStore';
import { listenProxy } from '../proxy/listen';
import { CloudCodeRouting } from '../proxy/cloudCodeRouting';
import * as customRequest from '../proxy/customRequest';
import * as googlePoolFailover from '../proxy/googlePoolFailover';
import * as loopbackSecurity from '../proxy/loopbackSecurity';
import * as subagentRoutingModule from '../proxy/subagentRouting';
import * as subagentModels from '../proxy/subagentModels';
import * as nativeSubagentResponse from '../proxy/nativeSubagentResponse';
import type { ProxyStartOptions } from '../proxy';
import * as addonSettings from '../addonSettings';
import * as diagnosticsModule from '../diagnostics';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const compiledProxy = ts.transpileModule(fs.readFileSync(path.resolve('src/proxy.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;

const servers: http.Server[] = [];
const proxies: { stopProxy(): Promise<void> }[] = [];
const directories: string[] = [];

const codec = {
  encryptString: (value: string) => `enc:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : value,
};

afterEach(async () => {
  for (const server of servers) server.closeAllConnections();
  for (const proxy of proxies.splice(0)) await proxy.stopProxy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('agy-orch-roles-')) {
      throw new Error('Unexpected fixture cleanup path');
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'agy-orch-roles-'));
  directories.push(directory);
  return directory;
}

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenProxy(server, 0)}`;
}

async function proxyFixture(
  upstream: string,
  models: Record<string, unknown>[],
  ideCloudCodeRouting = false,
  lookup?: ConstructorParameters<typeof CloudCodeRouting>[1],
) {
  const directory = makeTempDir();
  fs.writeFileSync(path.join(directory, 'custom_models.json'), JSON.stringify({ models }));
  const forwarded: { target: string; headers: http.OutgoingHttpHeaders }[] = [];
  const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const dependencies: Record<string, unknown> = {
    http: {
      ...http,
      createServer: (handler: http.RequestListener) => {
        const server = http.createServer(handler);
        servers.push(server);
        return server;
      },
    },
    https: {
      request: (target: URL, options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
        forwarded.push({ target: target.href, headers: { ...options.headers } });
        return http.request(new URL(target.pathname + target.search, upstream), options, callback);
      },
    },
    fs,
    path,
    zlib,
    electron: { app: { getAppPath: () => path.resolve('scratch/orchestrator-roles-fixture') } },
    'electron-log': log,
    './proxy/shared': { startCleanupInterval: vi.fn(), stopCleanupInterval: vi.fn(), recordOfficialQuota: vi.fn() },
    './proxy/modelUtils': modelUtils,
    './proxy/modelCatalog': modelCatalog,
    './modelIdentity': modelIdentity,
    './proxy/subagentRouting': subagentRoutingModule,
    './proxy/subagentModels': subagentModels,
    './proxy/googlePoolFailover': googlePoolFailover,
    './proxy/nativeSubagentResponse': nativeSubagentResponse,
    './proxy/cloudCodeRouting': {
      CloudCodeRouting: class extends CloudCodeRouting {
        constructor() {
          super(Date.now, lookup);
        }
      },
    },
    './proxy/customRequest': customRequest,
    './modelStore': { readModelConfig: () => models, writeJsonAtomic },
    './schemaValidator': { validateCustomModel },
    './cryptoStore': {
      isEncryptionAvailable: () => false,
      encryptModels: (items: unknown) => JSON.parse(JSON.stringify(items)),
      protectStoredSecret: (value: string) => value,
      decryptModels: (items: unknown) => JSON.parse(JSON.stringify(items)),
      decryptString: (value: string) => value,
      removePlaintextBackup: () => false,
    },
    './proxy/loopbackSecurity': loopbackSecurity,
    './addonSettings': addonSettings,
    './diagnostics': diagnosticsModule,
    './proxy/listen': {
      getRequiredProxyPort: () => undefined,
      listenProxy: (server: http.Server) => listenProxy(server, 0),
    },
  };
  const module = {
    exports: {} as { startProxy(options: ProxyStartOptions): Promise<number>; stopProxy(): Promise<void> },
  };
  runInNewContext(compiledProxy, {
    module,
    exports: module.exports,
    URL,
    Buffer,
    AbortController,
    process,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      if (!Object.hasOwn(dependencies, id)) throw new Error(`Unexpected proxy dependency: ${id}`);
      return dependencies[id];
    },
  });
  proxies.push(module.exports);
  const port = await module.exports.startProxy({ dataDirectory: directory, ideCloudCodeRouting });
  return { url: `http://127.0.0.1:${port}`, forwarded, log, directory };
}

function post(url: string, body = '{}') {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer orchestrator-roles-token',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'accept-encoding': 'gzip',
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () =>
          resolve({ status: response.statusCode || 0, headers: response.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    request.setTimeout(3000, () => request.destroy(new Error('Request timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

describe('mergeOrchestratorModelRoles', () => {
  const sampleResponse = () => ({
    experimentIds: ['101', '202'],
    flags: [
      { name: 'use-aicode-mendel', boolValue: false },
      {
        name: 'orchestrator-model-roles',
        flagId: '42',
        stringValue: JSON.stringify({
          orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
          executors: ['gemini-4-hydrogen'],
        }),
      },
      { name: 'other-flag', intValue: '7' },
    ],
  });

  it('appends opted-in catalog IDs to requested roles only, keeping existing order and other flags intact', () => {
    const upstream = sampleResponse();
    const orchOnly = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['custom-planner'],
      executors: [],
    });
    expect(orchOnly.changed).toBe(true);
    const flags = (orchOnly.payload as { flags: Record<string, unknown>[] }).flags;
    expect(flags[0]).toEqual({ name: 'use-aicode-mendel', boolValue: false });
    expect(flags[2]).toEqual({ name: 'other-flag', intValue: '7' });
    expect(flags[1].flagId).toBe('42');
    expect(JSON.parse(flags[1].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5', 'custom-planner'],
      executors: ['gemini-4-hydrogen'],
    });

    const execOnly = mergeOrchestratorModelRoles(upstream, {
      orchestrators: [],
      executors: ['custom-worker'],
    });
    expect(execOnly.changed).toBe(true);
    const execFlags = (execOnly.payload as { flags: Record<string, unknown>[] }).flags;
    expect(JSON.parse(execFlags[1].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
  });

  it('supports snake_case string_value while preserving field name', () => {
    const upstream = {
      flags: [
        {
          name: 'orchestrator-model-roles',
          string_value: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
        },
      ],
    };
    const merged = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['custom-a'],
      executors: ['custom-b'],
    });
    expect(merged.changed).toBe(true);
    const flag = (merged.payload as { flags: Record<string, unknown>[] }).flags[0];
    expect(flag.stringValue).toBeUndefined();
    expect(JSON.parse(flag.string_value as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-a'],
      executors: ['gemini-4-hydrogen', 'custom-b'],
    });
  });

  it('adds no duplicates and never reorders or removes existing entries', () => {
    const upstream = sampleResponse();
    const alreadyPresent = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen'],
    });
    expect(alreadyPresent.changed).toBe(false);
    expect(alreadyPresent.payload).toBe(upstream);

    const mixed = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['claude-opus-5-5', 'custom-new', 'custom-new'],
      executors: ['gemini-4-hydrogen', 'custom-exec', 'custom-exec'],
    });
    expect(mixed.changed).toBe(true);
    const parsed = JSON.parse((mixed.payload as { flags: Record<string, unknown>[] }).flags[1].stringValue as string);
    expect(parsed.orchestrators).toEqual(['gemini-4-neon', 'claude-opus-5-5', 'custom-new']);
    expect(parsed.executors).toEqual(['gemini-4-hydrogen', 'custom-exec']);
  });

  it('leaves response unchanged when flag is missing, malformed, or response has unexpected shape', () => {
    const roles = { orchestrators: ['custom-a'], executors: ['custom-b'] };
    const cases: unknown[] = [
      null,
      [],
      {},
      { flags: 'not-an-array' },
      { flags: [{ name: 'other-flag', stringValue: '{}' }] },
      { flags: [{ name: 'orchestrator-model-roles', boolValue: true }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{not-valid-json' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '[]' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{"orchestrators":["a"]}' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{"orchestrators":"a","executors":[]}' }] },
    ];
    for (const payload of cases) {
      const result = mergeOrchestratorModelRoles(payload, roles);
      expect(result.changed).toBe(false);
      expect(result.payload).toBe(payload);
    }
  });
});

describe('nativeRoles schema validation and JSON import', () => {
  const baseModel = {
    name: 'models/deepseek',
    displayName: 'DeepSeek',
    provider: 'openai',
    apiUrl: 'https://api.example.com/v1',
    apiKey: 'secret-key',
    externalModelName: 'deepseek-v4.1-flash',
  };

  it('accepts omitted, empty, single, and dual roles and rejects invalid or duplicate entries', () => {
    expect(validateCustomModel({ ...baseModel }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: [] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator'] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['executor'] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator', 'executor'] }).valid).toBe(true);

    expect(validateCustomModel({ ...baseModel, nativeRoles: ['planner'] }).valid).toBe(false);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator', 'orchestrator'] }).valid).toBe(false);
    expect(validateCustomModel({ ...baseModel, nativeRoles: 'orchestrator' }).valid).toBe(false);
  });

  it('preserves nativeRoles through JSON import and drops empty arrays on save', () => {
    const dir = makeTempDir();
    const store = new ModelStore(path.join(dir, 'custom_models.json'), codec);
    store.import(
      JSON.stringify({
        models: [
          { ...baseModel, name: 'models/orch', nativeRoles: ['orchestrator'] },
          { ...baseModel, name: 'models/both', nativeRoles: ['orchestrator', 'executor'] },
          { ...baseModel, name: 'models/none', nativeRoles: [] },
        ],
      }),
    );
    const saved = store.read();
    expect(saved.find((m) => m.name === 'models/orch')?.nativeRoles).toEqual(['orchestrator']);
    expect(saved.find((m) => m.name === 'models/both')?.nativeRoles).toEqual(['orchestrator', 'executor']);
    expect(saved.find((m) => m.name === 'models/none')).not.toHaveProperty('nativeRoles');
  });
});

describe('Cloud Code /v1internal:listExperiments proxy boundary', () => {
  const makeModel = (
    name: string,
    externalModelName: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    name,
    displayName: externalModelName,
    provider: 'openai',
    apiUrl: 'https://provider.example/v1',
    apiKey: 'secret-key',
    encrypted: true,
    externalModelName,
    enabled: true,
    ...extra,
  });

  it('isolates the AICode prefix from ordinary Gemini requests and preserves query parameters', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url }));
    });
    const proxy = await proxyFixture(upstream, []);
    await post(`${proxy.url}/aicode/v1alpha:other?version=1`);
    await post(`${proxy.url}/v1beta/cachedContents`);
    await post(`${proxy.url}/v1beta/files`);
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual([
      'https://aicode.googleapis.com/v1alpha:other?version=1',
      'https://generativelanguage.googleapis.com/v1beta/cachedContents',
      'https://generativelanguage.googleapis.com/v1beta/files',
    ]);
  });

  it('merges only opted-in AICode roles and passes unexpected flags through unchanged', async () => {
    const ok = {
      experiment_config: {
        experiment_flags: [
          { name: 'unrelated', bool_value: true },
          { name: 'orchestrator-model-roles', string_value: '{"orchestrators":["native"],"executors":["native"]}' },
        ],
      },
    };
    const missing = { experimentConfig: { experimentFlags: [{ name: 'unrelated' }] } };
    const broken = { experimentConfig: { experimentFlags: [{ name: 'orchestrator-model-roles', stringValue: 'bad' }] } };
    const upstream = await serve((req, res) => {
      const payload = req.url?.endsWith('missing') ? missing : req.url?.endsWith('broken') ? broken : ok;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
    const ordinary = makeModel('models/ordinary', 'ordinary');
    const configUrl = '/aicode/v1alpha:fetchConfig';
    const without = await proxyFixture(upstream, [ordinary]);
    expect(await (await fetch(without.url + configUrl)).json()).toEqual(ok);
    const withOptIn = await proxyFixture(upstream, [
      ordinary,
      makeModel('models/local-orchestrator', 'local-orchestrator', { nativeRoles: ['orchestrator'] }),
    ]);
    const body = await (await fetch(withOptIn.url + configUrl)).json();
    const flags = body.experiment_config.experiment_flags;
    expect(flags[0]).toEqual(ok.experiment_config.experiment_flags[0]);
    const roles = JSON.parse(flags[1].string_value);
    expect(roles.orchestrators).toHaveLength(2);
    expect(roles.orchestrators[0]).toBe('native');
    expect(roles.executors).toEqual(['native']);
    expect(await (await fetch(withOptIn.url + configUrl + '?case=missing')).text()).toBe(JSON.stringify(missing));
    expect(await (await fetch(withOptIn.url + configUrl + '?case=broken')).text()).toBe(JSON.stringify(broken));
  });

  it('forwards /v1internal:listExperiments untouched when no enabled model opts in', async () => {
    const rawUpstream = JSON.stringify({
      flags: [
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
        },
        { name: 'use-aicode-mendel', boolValue: true },
      ],
    });
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(rawUpstream);
      });
    });
    const proxy = await proxyFixture(upstream, [
      makeModel('models/ordinary', 'ordinary-model'),
      makeModel('models/disabled-opted', 'disabled-model', {
        enabled: false,
        nativeRoles: ['orchestrator', 'executor'],
      }),
    ]);

    const result = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(result.status).toBe(200);
    expect(result.body.toString('utf8')).toBe(rawUpstream);
  });

  // The language server polls listExperiments. Without an opted-in model the proxy must not
  // allocate native identities (a file lock and a write) on every poll.
  it('does not allocate model identities for listExperiments when no enabled model opts in', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ flags: [] }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary', 'ordinary-model')]);
    for (let poll = 0; poll < 3; poll++) {
      expect((await post(`${proxy.url}/v1internal:listExperiments`)).status).toBe(200);
    }
    expect(fs.readdirSync(proxy.directory).filter((name) => name.startsWith('custom_model_identities'))).toEqual([]);
  });

  it('appends exact catalog IDs for opted-in roles only on the same cloudCodeRouting route', async () => {
    const upstreamExperiments = {
      experimentIds: ['9001'],
      flags: [
        { name: 'use-aicode-mendel', boolValue: false },
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({
            orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
            executors: ['gemini-4-hydrogen'],
          }),
        },
        { name: 'keep-me', stringValue: 'untouched' },
      ],
    };
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/v1internal:fetchAvailableModels')) {
          res.end(JSON.stringify({ models: { 'gemini-4-neon': { displayName: 'Gemini 4 Neon' } } }));
          return;
        }
        res.end(JSON.stringify(upstreamExperiments));
      });
    });
    const lookup = vi.fn().mockResolvedValue({ status: 200, body: { paidTier: { usesGcpTos: true } } });
    const proxy = await proxyFixture(
      upstream,
      [
        makeModel('models/orch-only', 'planner-alpha', { nativeRoles: ['orchestrator'] }),
        makeModel('models/exec-only', 'worker-beta', { nativeRoles: ['executor'] }),
        makeModel('models/both-roles', 'dual-gamma', { nativeRoles: ['orchestrator', 'executor'] }),
        makeModel('models/default-off', 'plain-delta'),
        makeModel('models/disabled-dual', 'disabled-eps', {
          enabled: false,
          nativeRoles: ['orchestrator', 'executor'],
        }),
      ],
      true,
      lookup,
    );

    const catalogRes = await post(`${proxy.url}/v1internal:fetchAvailableModels`);
    expect(catalogRes.status).toBe(200);
    const catalogModels = Object.keys(
      (JSON.parse(catalogRes.body.toString('utf8')) as { models: Record<string, unknown> }).models,
    );

    const expRes = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(expRes.status).toBe(200);
    expect(proxy.log.error).not.toHaveBeenCalled();

    // Same cloudCodeRouting account route as fetchAvailableModels, and uncompressed request.
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual([
      'https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
      'https://cloudcode-pa.googleapis.com/v1internal:listExperiments',
    ]);
    expect(proxy.forwarded[1].headers['accept-encoding']).toBeUndefined();

    const parsed = JSON.parse(expRes.body.toString('utf8')) as {
      experimentIds: string[];
      flags: Record<string, unknown>[];
    };
    expect(parsed.experimentIds).toEqual(['9001']);
    expect(parsed.flags[0]).toEqual({ name: 'use-aicode-mendel', boolValue: false });
    expect(parsed.flags[2]).toEqual({ name: 'keep-me', stringValue: 'untouched' });

    const roles = JSON.parse(parsed.flags[1].stringValue as string) as {
      orchestrators: string[];
      executors: string[];
    };
    expect(roles.orchestrators).toEqual([
      'gemini-4-neon',
      'claude-opus-5-5',
      'custom-planner-alpha',
      'custom-dual-gamma',
    ]);
    expect(roles.executors).toEqual(['gemini-4-hydrogen', 'custom-worker-beta', 'custom-dual-gamma']);

    // Every appended ID matches what fetchAvailableModels advertises.
    for (const id of ['custom-planner-alpha', 'custom-worker-beta', 'custom-dual-gamma']) {
      expect(catalogModels).toContain(id);
    }
    expect(roles.orchestrators).not.toContain('custom-worker-beta');
    expect(roles.executors).not.toContain('custom-planner-alpha');
    expect(roles.orchestrators).not.toContain('custom-plain-delta');
    expect(roles.executors).not.toContain('custom-plain-delta');
    expect(roles.orchestrators).not.toContain('custom-disabled-eps');
    expect(roles.executors).not.toContain('custom-disabled-eps');
  });

  it('passes missing flag, malformed JSON, and non-200 responses through unchanged', async () => {
    const responses = [
      { status: 200, body: '{"flags":[{"name":"other","boolValue":true}]}' },
      { status: 200, body: '{"flags":[{"name":"orchestrator-model-roles","stringValue":"{broken"}]}' },
      { status: 403, body: '{"error":{"status":"PERMISSION_DENIED"}}' },
    ];
    let index = 0;
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        const next = responses[index++];
        res.writeHead(next.status, { 'content-type': 'application/json' });
        res.end(next.body);
      });
    });
    const proxy = await proxyFixture(upstream, [
      makeModel('models/orch', 'planner-alpha', { nativeRoles: ['orchestrator'] }),
    ]);

    for (const expected of responses) {
      const result = await post(`${proxy.url}/v1internal:listExperiments`);
      expect(result.status).toBe(expected.status);
      expect(result.body.toString('utf8')).toBe(expected.body);
    }
  });
});
