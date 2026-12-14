import { describe, expect, it, vi } from 'vitest';
import { defaultAddonSettings, parseAddonSettings, readAddonSettings } from '../addonSettings';
import { mergeCloudCodeCatalog } from '../proxy/modelCatalog';

describe('addon settings file', () => {
  it('defaults to no hidden models', () => {
    expect(defaultAddonSettings()).toEqual({ hiddenNativeModels: [] });
    expect(parseAddonSettings('{}')).toEqual({ hiddenNativeModels: [] });
  });

  it('reads hidden model IDs with a byte order mark, models/ prefixes and duplicates', () => {
    const warn = vi.fn();
    expect(
      parseAddonSettings('﻿{"hiddenNativeModels":[" gemini-carbon ","models/gemini-neon","gemini-carbon"]}', warn),
    ).toEqual({ hiddenNativeModels: ['gemini-carbon', 'gemini-neon'] });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', '{', 'is not valid JSON'],
    ['an array', '[]', 'must contain a JSON object'],
    ['a string list', '{"hiddenNativeModels":"gemini-carbon"}', 'must be an array of model IDs'],
    ['an empty ID', '{"hiddenNativeModels":[""]}', 'must be an array of model IDs'],
    ['a non-string ID', '{"hiddenNativeModels":[1]}', 'must be an array of model IDs'],
  ])('reports %s and keeps the defaults', (_label, text, message) => {
    const warn = vi.fn();
    expect(parseAddonSettings(text, warn)).toEqual({ hiddenNativeModels: [] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
  });

  it('reports unknown keys without dropping known ones', () => {
    const warn = vi.fn();
    expect(parseAddonSettings('{"hiddenNativeModel":["a"],"hiddenNativeModels":["b"]}', warn)).toEqual({
      hiddenNativeModels: ['b'],
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"hiddenNativeModel"'));
  });

  it('uses the defaults for a missing or unreadable file', () => {
    const warn = vi.fn();
    expect(readAddonSettings({ existsSync: () => false, readFileSync: vi.fn() }, 'addon_settings.json', warn)).toEqual(
      { hiddenNativeModels: [] },
    );
    expect(warn).not.toHaveBeenCalled();
    const unreadable = {
      existsSync: () => true,
      readFileSync: () => {
        throw new Error('EACCES');
      },
    };
    expect(readAddonSettings(unreadable, 'addon_settings.json', warn)).toEqual({ hiddenNativeModels: [] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EACCES'));
  });
});

interface Catalog {
  models: Record<string, unknown>;
  agentModelSorts: { groups: { modelIds: string[] }[] }[];
}

describe('hidden native models in the picker catalog', () => {
  const entry = (slug: string) => ({
    slug,
    mapEntry: { displayName: slug },
    listEntry: { name: `models/${slug}`, displayName: slug },
  });
  const upstream = () => ({
    models: {
      'gemini-flash': { displayName: 'Flash', supportsOrchestrator: true },
      'gemini-carbon': { displayName: 'Carbon', supportsOrchestrator: true },
      'claude-opus': { displayName: 'Opus' },
    },
    agentModelSorts: [
      {
        displayName: 'Recommended',
        groups: [
          { displayName: 'Available', modelIds: ['gemini-flash'] },
          { displayName: 'Locked', modelIds: ['gemini-carbon', 'claude-opus'] },
        ],
      },
    ],
  });

  it('removes hidden IDs from the groups and keeps their entries and role flags', () => {
    const result = mergeCloudCodeCatalog(upstream(), [entry('custom-a')], ['gemini-carbon']) as unknown as Catalog;
    expect(result.models['gemini-carbon']).toEqual({ displayName: 'Carbon', supportsOrchestrator: true });
    expect(result.agentModelSorts[0].groups).toEqual([
      { displayName: 'Available', modelIds: ['gemini-flash', 'custom-a'] },
      { displayName: 'Locked', modelIds: ['claude-opus', 'custom-a'] },
    ]);
  });

  it('drops a group that hiding leaves empty', () => {
    const result = mergeCloudCodeCatalog(upstream(), [entry('custom-a')], ['gemini-carbon', 'claude-opus']) as unknown as Catalog;
    expect(result.agentModelSorts[0].groups).toEqual([
      { displayName: 'Available', modelIds: ['gemini-flash', 'custom-a'] },
    ]);
    expect(Object.keys(result.models)).toEqual(expect.arrayContaining(['gemini-carbon', 'claude-opus']));
  });

  it('never hides a custom model, and hides native models without any custom model', () => {
    const custom = mergeCloudCodeCatalog(upstream(), [entry('custom-a')], ['custom-a']) as unknown as Catalog;
    expect(custom.agentModelSorts[0].groups.flatMap((group) => group.modelIds)).toContain('custom-a');
    const native = mergeCloudCodeCatalog(upstream(), [], ['gemini-flash']) as unknown as Catalog;
    expect(native.agentModelSorts[0].groups).toEqual([
      { displayName: 'Locked', modelIds: ['gemini-carbon', 'claude-opus'] },
    ]);
  });

  it('returns the same catalog as before when nothing is hidden', () => {
    expect(mergeCloudCodeCatalog(upstream(), [entry('custom-a')], [])).toEqual(
      mergeCloudCodeCatalog(upstream(), [entry('custom-a')]),
    );
    expect(mergeCloudCodeCatalog(upstream(), [], [])).toEqual(upstream());
  });
});
