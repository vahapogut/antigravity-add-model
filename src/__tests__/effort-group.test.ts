import { describe, expect, it, vi } from 'vitest';
import {
  catalogModelSlug,
  effortGroupConflicts,
  fallbackModelDisplayName,
  legacyModelSlug,
  withEffortGroups,
  type EffortGroup,
} from '../proxy/modelCatalog';
import type { CustomModel } from '../proxy';
import { validateCustomModel, validateCustomModels } from '../schemaValidator';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const levels: EffortGroup['suffix'][] = ['xhigh', 'low', 'high', 'medium'];
const model = (suffix: EffortGroup['suffix']) =>
  ({
    name: `models/mux-luna-${suffix}`,
    externalModelName: 'example/gpt-luna',
    effortGroup: {
      id: 'mux-luna',
      displayName: 'Luna',
      suffix,
      label: suffix === 'xhigh' ? 'Extra High' : suffix,
    },
  }) as unknown as CustomModel;

describe('effort groups', () => {
  it('names entries custom-<group>-<suffix> even when they share one upstream model', () => {
    const models = levels.map(model);
    expect(models.map((item) => catalogModelSlug(item, models)).sort()).toEqual([
      'custom-mux-luna-high',
      'custom-mux-luna-low',
      'custom-mux-luna-medium',
      'custom-mux-luna-xhigh',
    ]);
    expect(fallbackModelDisplayName(models[1])).toBe('Luna (low)');
  });

  it('declares one grouped row with ordered levels, keeping native groups', () => {
    type Grouped = { groupedModels: Record<string, { supportedThinkingLevels: { thinkingSuffix: string }[] }> };
    const result = withEffortGroups({ groupedModels: { native: { displayName: 'N' } } }, levels.map(model)) as Grouped;
    expect(Object.keys(result.groupedModels)).toEqual(['native', 'custom-mux-luna']);
    expect(
      result.groupedModels['custom-mux-luna'].supportedThinkingLevels.map((level) => level.thinkingSuffix),
    ).toEqual(['low', 'medium', 'high', 'xhigh']);
  });

  it('leaves the catalog untouched without groups and rejects a bad group', () => {
    const plain = { models: {} };
    expect(withEffortGroups(plain, [{ name: 'models/x' } as CustomModel])).toBe(plain);
    const bad = { ...model('low'), effortGroup: { id: 'Bad Id', displayName: 'x', label: 'x', suffix: 'low' } };
    expect(validateCustomModel(bad as never).valid).toBe(false);
  });

  it('never reuses a native ID, even when the group id matches one', () => {
    const native = {
      ...model('high'),
      effortGroup: { id: 'gemini-3-pro', displayName: 'G', label: 'High', suffix: 'high' },
    };
    const result = withEffortGroups({ groupedModels: { 'gemini-3-pro': { displayName: 'native' } } }, [
      native as never,
    ]) as {
      groupedModels: Record<string, { displayName: string }>;
    };
    expect(catalogModelSlug(native as never, [native as never])).toBe('custom-gemini-3-pro-high');
    expect(result.groupedModels['gemini-3-pro'].displayName).toBe('native');
    expect(result.groupedModels['custom-gemini-3-pro'].displayName).toBe('G');
  });

  it('rejects two models with the same group id and suffix', () => {
    const first = model('low');
    const second = { ...model('low'), name: 'models/mux-luna-low-copy' } as CustomModel;
    const conflicts = effortGroupConflicts([first, second]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].names).toEqual(['models/mux-luna-low', 'models/mux-luna-low-copy']);
    expect(
      validateCustomModels([
        { ...first, apiUrl: 'http://x', provider: 'openai' },
        { ...second, apiUrl: 'http://x', provider: 'openai' },
      ]).valid,
    ).toBe(false);
    expect(effortGroupConflicts(levels.map(model))).toEqual([]);
  });

  it('keeps a plain model off a group ID instead of letting one win', () => {
    const grouped = model('low');
    const plain = { name: 'models/other', externalModelName: 'mux-luna-low' } as CustomModel;
    expect(legacyModelSlug(plain)).toBe('custom-mux-luna-low');
    expect(effortGroupConflicts([grouped, plain])[0].names).toEqual(['models/mux-luna-low']);
    expect(catalogModelSlug(plain, [grouped, plain])).not.toBe('custom-mux-luna-low');
    expect(catalogModelSlug(plain, [plain])).toBe('custom-mux-luna-low');
  });
});
