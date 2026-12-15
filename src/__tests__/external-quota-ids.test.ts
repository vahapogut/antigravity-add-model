import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { allocateModelIdentities } from '../modelIdentity';
import { createModelActions } from '../modelActions';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
describe('external quota metadata', () => {
  it('publishes native enum IDs only, excludes native quota routes, and invalidates changed configuration', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-external-quota-')); directories.push(dir);
    const filename = path.join(dir, 'custom_models.json'); fs.writeFileSync(filename, '{}');
    const models = [
      { name: 'models/external', provider: 'openai', apiUrl: 'https://provider.example/v1', apiKey: 'private-test-key', enabled: true },
      { name: 'models/native', provider: 'google-cloudcode', apiUrl: 'https://daily-cloudcode-pa.googleapis.com', enabled: true },
      { name: 'models/native-url', provider: 'custom', apiUrl: 'https://aicode.googleapis.com', enabled: true },
      { name: 'models/disabled', provider: 'openai', apiUrl: 'https://provider.example/v1', enabled: false },
    ];
    const identities = allocateModelIdentities(dir, models);
    const list = vi.fn(() => models);
    const actions = createModelActions({ store: { filename, list } } as never);
    const ids = actions['storage:get-external-quota-model-ids']();
    expect(ids).toEqual([identities.find((model) => model.name === 'models/external')!.placeholderValue]);
    expect(JSON.stringify(ids)).not.toContain('private-test-key');
    actions['storage:get-external-quota-model-ids']();
    expect(list).toHaveBeenCalledTimes(1);
    models[0].enabled = false; fs.writeFileSync(filename, '{"changed":true}');
    expect(actions['storage:get-external-quota-model-ids']()).toEqual([]);
  });
  it('fails closed when the identity registry is unavailable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-external-quota-')); directories.push(dir);
    const filename = path.join(dir, 'custom_models.json'); fs.writeFileSync(filename, '{}');
    const actions = createModelActions({ store: { filename, list: () => [] } } as never);
    expect(actions['storage:get-external-quota-model-ids']()).toEqual([]);
  });
});
