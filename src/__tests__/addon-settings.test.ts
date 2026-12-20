import { describe, expect, it, vi } from 'vitest';
import { defaultAddonSettings, parseAddonSettings, readAddonSettings } from '../addonSettings';
import { mergeCloudCodeCatalog } from '../proxy/modelCatalog';

describe('addon settings file', () => {
  it('defaults to no hidden models', () => {
    expect(defaultAddonSettings()).toEqual({
      hiddenNativeModels: [],
      subagentTierMap: {},
      subagentTypeMap: {},
      modelAliases: {},
    });
    expect(parseAddonSettings('{}')).toEqual({
      hiddenNativeModels: [],
      subagentTierMap: {},
      subagentTypeMap: {},
      modelAliases: {},
    });
  });

  it('reads hidden model IDs with a byte order mark, models/ prefixes and duplicates', () => {
    const warn = vi.fn();
    expect(
      parseAddonSettings('﻿{"hiddenNativeModels":[" gemini-carbon ","models/gemini-neon","gemini-carbon"]}', warn),
    ).toEqual({
      hiddenNativeModels: ['gemini-carbon', 'gemini-neon'],
      subagentTierMap: {},
      subagentTypeMap: {},
      modelAliases: {},
    });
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
    expect(parseAddonSettings(text, warn)).toEqual({
      hiddenNativeModels: [],
      subagentTierMap: {},
      subagentTypeMap: {},
      modelAliases: {},
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
  });

  it('reports unknown keys without dropping known ones', () => {
    const warn = vi.fn();
    expect(parseAddonSettings('{"hiddenNativeModel":["a"],"hiddenNativeModels":["b"]}', warn)).toEqual({
      hiddenNativeModels: ['b'],
      subagentTierMap: {},
      subagentTypeMap: {},
      modelAliases: {},
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"hiddenNativeModel"'));
  });

  it('reads a subagent tier map and reports unknown tiers and invalid targets', () => {
    const warn = vi.fn();
    expect(
      parseAddonSettings(
        '{"subagentTierMap":{"flash":" models/local-small ","pro":"models/local-large","turbo":"x","inherit":""}}',
        warn,
      ).subagentTierMap,
    ).toEqual({ flash: 'models/local-small', pro: 'models/local-large' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('unknown tier "turbo"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('subagentTierMap.inherit'));
    expect(parseAddonSettings('{"subagentTierMap":["flash"]}', warn).subagentTierMap).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('must be an object'));
  });

  it('reads a subagent type map with lower-case keys and reports invalid types and targets', () => {
    const warn = vi.fn();
    expect(
      parseAddonSettings(
        JSON.stringify({
          subagentTypeMap: { Browser: ' Inherit ', research: '@review', 'bad type': 'x', empty: '' },
        }),
        warn,
      ).subagentTypeMap,
    ).toEqual({ browser: 'inherit', research: '@review' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Ignoring subagent type "bad type"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('subagentTypeMap.empty'));
    expect(parseAddonSettings('{"subagentTypeMap":["browser"]}', warn).subagentTypeMap).toEqual({});
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('subagentTypeMap in addon_settings.json must be an object'),
    );
  });

  it('reads @ model aliases and reports invalid names and targets', () => {
    const warn = vi.fn();
    expect(
      parseAddonSettings(
        JSON.stringify({
          modelAliases: {
            '@review': ' models/high ',
            '@cheap.v2': 'models/low',
            review: 'models/x',
            '@chain': '@review',
            '@empty': '',
          },
        }),
        warn,
      ).modelAliases,
    ).toEqual({ '@review': 'models/high', '@cheap.v2': 'models/low' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Ignoring alias "review"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('modelAliases.@chain'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('modelAliases.@empty'));
  });

  it('reads the native overflow model and rejects a non-string value', () => {
    const warn = vi.fn();
    expect(parseAddonSettings('{"nativeOverflowModel":" @cheap "}', warn).nativeOverflowModel).toBe('@cheap');
    expect(parseAddonSettings('{"nativeOverflowModel":7}', warn).nativeOverflowModel).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nativeOverflowModel'));
  });

  it('parses and warns again only after the file changed', () => {
    const warn = vi.fn();
    let text = '{"modelAliases":{"bad":"x"}}';
    const fs = { existsSync: () => true, readFileSync: () => text };
    readAddonSettings(fs, '/data/cache-test.json', warn);
    readAddonSettings(fs, '/data/cache-test.json', warn);
    expect(warn).toHaveBeenCalledTimes(1);
    text = '{"modelAliases":{"@ok":"models/x"}}';
    expect(readAddonSettings(fs, '/data/cache-test.json', warn).modelAliases).toEqual({ '@ok': 'models/x' });
  });

  it('uses the defaults for a missing or unreadable file', () => {
    const warn = vi.fn();
    expect(readAddonSettings({ existsSync: () => false, readFileSync: vi.fn() }, 'addon_settings.json', warn)).toEqual(
      { hiddenNativeModels: [], subagentTierMap: {}, subagentTypeMap: {}, modelAliases: {} },
    );
    expect(warn).not.toHaveBeenCalled();
    const unreadable = {
      existsSync: () => true,
      readFileSync: () => {
        throw new Error('EACCES');
      },
    };
    expect(readAddonSettings(unreadable, 'addon_settings.json', warn)).toEqual({ hiddenNativeModels: [], subagentTierMap: {}, subagentTypeMap: {}, modelAliases: {} });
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
