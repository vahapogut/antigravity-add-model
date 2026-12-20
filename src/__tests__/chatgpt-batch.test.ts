import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createModelManager } from '../modelManagement';
import { accountId, codec } from './helpers/chatgpt-fixture';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-batch-'));
  directories.push(directory);
  const manager = createModelManager(directory, codec, async () => {});
  const catalog = vi.spyOn(manager.chatgptPlan, 'models').mockResolvedValue([
    { id: 'gpt-one', displayName: 'One', contextWindow: 131072 },
    { id: 'gpt-two', displayName: 'Two' },
  ]);
  vi.spyOn(manager.chatgptPlan, 'list').mockReturnValue([
    { id: accountId, label: 'Fixture', connected: true, planUsage: true, needsWelcome: false, usageBlocked: false },
  ]);
  return { manager, catalog };
}
describe('ChatGPT batch model creation', () => {
  it('validates one account catalog and saves multiple choices atomically, without overwriting existing edits on retry', async () => {
    const { manager, catalog } = fixture();
    const input = {
      accountId,
      models: [
        { model: 'gpt-one', nativeRoles: ['orchestrator'] as ('orchestrator' | 'executor')[] },
        { model: 'gpt-two', contextWindow: 272000, nativeRoles: ['executor'] as ('orchestrator' | 'executor')[] },
      ],
    };
    expect(await manager.chatgptAddModels(input)).toMatchObject({ count: 2, skipped: 0 });
    expect(catalog).toHaveBeenCalledTimes(1);
    const models = manager.store.read();
    expect(models.map((item) => item.contextWindow)).toEqual([131072, 272000]);
    expect(models.map((item) => item.nativeRoles)).toEqual([['orchestrator'], ['executor']]);
    manager.saveModel({ ...models[0], displayName: 'User edit' });
    expect(await manager.chatgptAddModels(input)).toMatchObject({ count: 0, skipped: 2 });
    expect(manager.store.read()[0].displayName).toBe('User edit');
    expect(JSON.stringify(manager.store.export())).not.toMatch(/accessToken|refreshToken|encryptedTokens/);
  });
  it('does not save any models when a later choice has invalid settings or is absent from the account catalog', async () => {
    const { manager } = fixture();
    await expect(
      manager.chatgptAddModels({ accountId, models: [{ model: 'gpt-one' }, { model: 'gpt-two', contextWindow: 100 }] }),
    ).rejects.toThrow();
    expect(manager.store.read()).toEqual([]);
    await expect(
      manager.chatgptAddModels({ accountId, models: [{ model: 'gpt-one' }, { model: 'not-in-catalog' }] }),
    ).rejects.toThrow('available');
    expect(manager.store.read()).toEqual([]);
  });
});
