import { describe, expect, it, vi } from 'vitest';
import { catalogModelSlug, fallbackModelDisplayName, withEffortGroups, type EffortGroup } from '../proxy/modelCatalog';
import type { CustomModel } from '../proxy';
import { validateCustomModel } from '../schemaValidator';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const levels: EffortGroup['suffix'][] = ['xhigh', 'low', 'high', 'medium'];
const model = (suffix: EffortGroup['suffix']) =>
  ({
    name: `models/mux-luna-${suffix}`,
    externalModelName: 'example/gpt-luna',
    effortGroup: { id: 'mux-luna', displayName: 'Luna', suffix, label: suffix === 'xhigh' ? 'Extra High' : suffix },
  }) as unknown as CustomModel;

describe('effort groups', () => {
  it('names entries <group>-<suffix> even when they share one upstream model', () => {
    const models = levels.map(model);
    expect(models.map((item) => catalogModelSlug(item, models)).sort()).toEqual([
      'mux-luna-high', 'mux-luna-low', 'mux-luna-medium', 'mux-luna-xhigh',
    ]);
    expect(fallbackModelDisplayName(models[1])).toBe('Luna (low)');
  });

  it('declares one grouped row with ordered levels, keeping native groups', () => {
    type Grouped = { groupedModels: Record<string, { supportedThinkingLevels: { thinkingSuffix: string }[] }> };
    const result = withEffortGroups({ groupedModels: { native: { displayName: 'N' } } }, levels.map(model)) as Grouped;
    expect(Object.keys(result.groupedModels)).toEqual(['native', 'mux-luna']);
    expect(result.groupedModels['mux-luna'].supportedThinkingLevels.map((level) => level.thinkingSuffix)).toEqual([
      'low', 'medium', 'high', 'xhigh',
    ]);
  });

  it('leaves the catalog untouched without groups and rejects a bad group', () => {
    const plain = { models: {} };
    expect(withEffortGroups(plain, [{ name: 'models/x' } as CustomModel])).toBe(plain);
    const bad = { ...model('low'), effortGroup: { id: 'Bad Id', displayName: 'x', label: 'x', suffix: 'low' } };
    expect(validateCustomModel(bad as never).valid).toBe(false);
  });
});
