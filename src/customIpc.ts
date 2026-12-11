/** Addon-owned channels only; vendor desktop APIs are left intact. */
import { app, ipcMain, shell } from 'electron';
import * as path from 'node:path';
import * as cryptoStore from './cryptoStore';
import { createModelManager } from './modelManagement';
import { createModelActions } from './modelActions';
import { buildQuotaIndicator, readModelQuotaMarkers } from './nativeQuota';

export function registerCustomModelHandlers(): void {
  const manager = createModelManager(path.join(app.getPath('home'), '.gemini', 'antigravity'), cryptoStore, (url) =>
    shell.openExternal(url),
  );
  const handle = (channel: string, action: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, async (_event, ...args) => {
      try {
        return await action(...args);
      } catch (error) {
        if (channel === 'storage:get-custom-models' || channel === 'storage:export-custom-models') throw error;
        const status = (error as { status?: number }).status;
        return { success: false, error: (error as Error).message, ...(status ? { status } : {}) };
      }
    });
  };
  for (const [channel, action] of Object.entries(createModelActions(manager))) handle(channel, action);
  // Quota needs the sender's webContents: the Cloud Code client lives in that
  // renderer's main world, while pool snapshots remain in this process.
  ipcMain.handle('storage:get-quota-indicator', async (event, payload) => {
    try {
      const requested = (payload as { modelName?: unknown } | undefined)?.modelName;
      const modelName = typeof requested === 'string' && requested.trim() ? requested.slice(0, 256) : undefined;
      return await buildQuotaIndicator({ modelName, models: manager.store.list(), contents: event.sender });
    } catch {
      return { kind: 'unavailable', reason: 'error' };
    }
  });
  // The native picker owns per-model quotaInfo; read it in that renderer's main
  // world and expose only labels plus a semantic marker.
  ipcMain.handle('storage:get-model-quota-markers', async (event) => {
    try {
      const markers = await readModelQuotaMarkers(event.sender);
      return markers ? { ok: true, markers } : { ok: false, markers: [] };
    } catch {
      return { ok: false, markers: [] };
    }
  });
}
