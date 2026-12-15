import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

it('publishes only numeric model IDs and clears stale IDs when metadata IPC fails', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1:54321/', runScripts: 'outside-only',
  });
  try {
    await new Promise<void>((done) => dom.window.addEventListener('DOMContentLoaded', () => done(), { once: true }));
    const context = dom.getInternalVMContext();
    const metadata = vi.fn().mockResolvedValue([1434, 1302, 'secret', -1, 1.5]);
    let poll: (() => void) | undefined;
    const interval = vi.spyOn(dom.window, 'setInterval').mockImplementation(((fn: () => void, delay: number) => {
      if (delay === 2000) poll = fn;
      return 1;
    }) as typeof dom.window.setInterval);
    const changed = vi.fn();
    dom.window.addEventListener('antigravity-external-quota-models-changed', changed);
    context.exports = {};
    context.require = () => ({
      ipcRenderer: { invoke: (channel: string) => channel === 'storage:get-external-quota-model-ids' ? metadata() : Promise.resolve([]) },
      contextBridge: { executeInMainWorld: ({ func, args }: { func: (models: number[]) => void; args: unknown[] }) =>
        runInContext(`(${func.toString()})(...${JSON.stringify(args)})`, context) },
    });
    const compiled = ts.transpileModule(readFileSync('src/customPreload.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    runInContext(compiled, context);
    dom.window.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
    await new Promise<void>((done) => setImmediate(done));
    expect(context.__antigravityExternalQuotaModelsV1).toEqual([1434, 1302]);
    expect(Object.isFrozen(context.__antigravityExternalQuotaModelsV1)).toBe(true);
    metadata.mockRejectedValueOnce(new Error('metadata unavailable'));
    poll!();
    await new Promise<void>((done) => setImmediate(done));
    expect(context.__antigravityExternalQuotaModelsV1).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
    interval.mockRestore();
  } finally {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  }
});
