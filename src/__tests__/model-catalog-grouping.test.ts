import { describe, expect, it } from 'vitest';
import { catalogModelSlug, localModelSlug, mergeCloudCodeCatalog, resolveEffortGroup } from '../proxy/modelCatalog';

const low = { name: 'models/a-low', externalModelName: 'gpt-x', displayName: 'GPT X (Low)', reasoningEffort: 'low', effortGroup: 'GPT X' };
const high = { name: 'models/a-high', externalModelName: 'gpt-x', displayName: 'GPT X (High)', reasoningEffort: 'high', effortGroup: 'GPT X' };

describe('explicit effort group', () => {
  it('does not group models without effortGroup, even when names look like variants', () => {
    const a = { name: 'a', displayName: 'X (Low)', reasoningEffort: 'low' };
    const b = { name: 'b', displayName: 'X (High)', reasoningEffort: 'high' };
    expect(resolveEffortGroup(a)).toBeUndefined();
    expect(resolveEffortGroup(b)).toBeUndefined();
  });

  it('keeps catalog IDs identical to main with and without effortGroup', () => {
    const plainLow = { ...low, effortGroup: undefined };
    const plainHigh = { ...high, effortGroup: undefined };
    expect(catalogModelSlug(low, [low, high])).toBe(catalogModelSlug(plainLow, [plainLow, plainHigh]));
    expect(catalogModelSlug(high, [low, high])).toBe(catalogModelSlug(plainHigh, [plainLow, plainHigh]));
  });

  it('keeps local routing slug independent of display name', () => {
    expect(localModelSlug({ ...low, displayName: 'Renamed' })).toBe(localModelSlug(low));
  });

  it('emits one groupedModels entry with ordered levels for opted-in variants', () => {
    const groupA = resolveEffortGroup(low)!;
    const groupB = resolveEffortGroup(high)!;
    expect(groupA.groupSlug).toBe(groupB.groupSlug);
    const out = mergeCloudCodeCatalog({}, [
      { slug: 'x-low', mapEntry: {}, listEntry: {}, group: groupA },
      { slug: 'x-high', mapEntry: {}, listEntry: {}, group: groupB },
    ]) as any;
    const grouped = out.groupedModels[groupA.groupSlug];
    expect(grouped.displayName).toBe('GPT X');
    expect(grouped.supportedThinkingLevels.map((l: any) => l.thinkingSuffix)).toEqual(['low', 'high']);
  });

  it('does not emit groupedModels when nothing is opted in', () => {
    const out = mergeCloudCodeCatalog({}, [{ slug: 'x', mapEntry: {}, listEntry: {} }]) as any;
    expect(out.groupedModels).toBeUndefined();
  });
});
