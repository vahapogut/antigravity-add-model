import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync('src/desktop.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

async function fixture(proxyPort = 50999, lsPort = 54321) {
  const events = new Map<string, (...args: unknown[]) => void>();
  let intercept: (details: { url: string }, callback: ReturnType<typeof vi.fn>) => void;
  const register = vi.fn();
  const stop = vi.fn().mockResolvedValue(undefined);
  const setLanguageServerPortResolver = vi.fn();
  const showErrorBox = vi.fn();
  const nativeQuotaAsset = vi.fn().mockResolvedValue(undefined);
  const exported: { install?: (getPort: () => number) => void } = {};
  const dependencies = {
    electron: {
      app: { whenReady: () => Promise.resolve(), on: (name, fn) => events.set(name, fn) },
      session: { defaultSession: { webRequest: { onBeforeRequest: (fn) => (intercept = fn) } } },
      dialog: { showErrorBox },
    },
    './nativeFrontendQuota': { nativeQuotaAsset },
    './customIpc': { registerCustomModelHandlers: register },
    './proxy': { getProxyPort: () => proxyPort, stopProxy: stop, setLanguageServerPortResolver },
  };
  runInNewContext(compiled, { exports: exported, require: (name) => dependencies[name], URL, console });
  exported.install!(() => lsPort);
  exported.install!(() => lsPort);
  await Promise.resolve();
  return {
    events,
    register,
    stop,
    setLanguageServerPortResolver,
    showErrorBox,
    nativeQuotaAsset,
    async script(url: string, webContentsId = 1) {
      const webContents = webContentsId === 1 ? { getURL: () => 'http://127.0.0.1:54322/c/test' } : undefined;
      return await new Promise((resolve) => intercept!({ url, resourceType: 'script', webContentsId, webContents } as never, resolve as never));
    },
    request(url: string) {
      const callback = vi.fn();
      intercept!({ url }, callback);
      expect(callback).toHaveBeenCalledTimes(1);
      return callback.mock.calls[0][0];
    },
  };
}

describe('additive desktop integration', () => {
  const route = '/exa.language_server_pb.LanguageServerService/';
  it('repairs only a recognized script in the owning native window, preserving unknown scripts', async () => {
    const f = await fixture();
    const url = 'http://127.0.0.1:54322/main.js';
    expect(await f.script(url)).toEqual({});
    f.nativeQuotaAsset.mockResolvedValue('/nativeFrontendQuota/recognized.js');
    expect(await f.script(url)).toEqual({ redirectURL: 'http://127.0.0.1:50999/nativeFrontendQuota/recognized.js' });
    expect(await f.script('http://127.0.0.1:54323/main.js')).toEqual({});
    expect(await f.script(url, 2)).toEqual({});
    expect(f.nativeQuotaAsset).toHaveBeenCalledTimes(2);
  });

  it('registers only once, redirects local model lists and leaves generation to the LS', async () => {
    const f = await fixture();
    expect(f.register).toHaveBeenCalledTimes(1);
    expect(f.setLanguageServerPortResolver).toHaveBeenCalledTimes(1);
    expect(f.setLanguageServerPortResolver.mock.calls[0][0]()).toBe(54321);
    const url = `https://127.0.0.1:54321${route}GetAvailableModels`;
    expect(f.request(url)).toEqual({
      redirectURL: `http://127.0.0.1:50999/GetAvailableModels?ls=${encodeURIComponent(url)}`,
    });
    expect(f.request(`https://127.0.0.1:54321${route}SetCloudCodeURL`)).toEqual({ cancel: true });
    expect(f.request(`https://127.0.0.1:54321${route}GenerateContent`)).toEqual({});
  });

  it.each([
    'https://example.com:54321',
    'https://127.0.0.1:11111',
    'http://127.0.0.1:50999',
    'https://localhost.evil.example:54321',
  ])('does not intercept other origins: %s', async (origin) => {
    const f = await fixture();
    expect(f.request(`${origin}${route}GetAvailableModels`)).toEqual({});
    expect(f.request(`${origin}${route}SetCloudCodeURL`)).toEqual({});
  });

  it.each([
    [0, 54321],
    [50999, 0],
  ])('passes through without both local services (proxy %s, LS %s)', async (proxy, ls) => {
    const f = await fixture(proxy, ls);
    expect(f.request(`https://127.0.0.1:54321${route}SetCloudCodeURL`)).toEqual({});
  });

  it('closes its proxy on exit', async () => {
    const f = await fixture();
    f.events.get('will-quit')!();
    expect(f.stop).toHaveBeenCalledTimes(1);
  });

  it('reports document load failures while ignoring subframes and canceled navigation', async () => {
    const f = await fixture();
    const events = new Map<string, (...args: unknown[]) => void>();
    f.events.get('browser-window-created')!(
      {},
      {
        isDestroyed: () => false,
        webContents: { on: (name, callback) => events.set(name, callback) },
      },
    );
    const onFailed = events.get('did-fail-load')!;
    onFailed({}, -3, 'ERR_ABORTED', '', true);
    onFailed({}, -202, 'ERR_CERT_AUTHORITY_INVALID', '', false);
    expect(f.showErrorBox).not.toHaveBeenCalled();
    onFailed({}, -202, 'ERR_CERT_AUTHORITY_INVALID', '', true);
    expect(f.showErrorBox).toHaveBeenCalledWith(
      'Antigravity could not load',
      expect.stringContaining('ERR_CERT_AUTHORITY_INVALID'),
    );
  });
});
