/**
 * Addon-wide settings that do not belong to a single custom model.
 *
 * The file is optional and lives beside `custom_models.json`. Every setting is
 * off when it is missing, so an absent or empty file changes nothing.
 */
export const ADDON_SETTINGS_FILE = 'addon_settings.json';

export const SUBAGENT_TIERS = ['inherit', 'flash_lite', 'flash', 'pro'] as const;
export type SubagentTier = (typeof SUBAGENT_TIERS)[number];

export interface AddonSettings {
  /** Native model IDs removed from the picker groups (`agentModelSorts`). */
  hiddenNativeModels: string[];
  /** Saved custom model names for native subagent tiers, used only under built-in parents. */
  subagentTierMap: Partial<Record<SubagentTier, string>>;
}

interface SettingsReader {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}

const KNOWN_KEYS = new Set(['hiddenNativeModels', 'subagentTierMap']);

export function defaultAddonSettings(): AddonSettings {
  return { hiddenNativeModels: [], subagentTierMap: {} };
}

function modelIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    const id = item.trim().replace(/^models\//, '');
    if (!id || id.length > 256) return undefined;
    ids.push(id);
  }
  return [...new Set(ids)];
}

/** Parse the settings text. Invalid entries are reported and ignored, never guessed. */
export function parseAddonSettings(text: string, warn: (message: string) => void = () => {}): AddonSettings {
  const settings = defaultAddonSettings();
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    warn(`${ADDON_SETTINGS_FILE} is not valid JSON; using the defaults`);
    return settings;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warn(`${ADDON_SETTINGS_FILE} must contain a JSON object; using the defaults`);
    return settings;
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KNOWN_KEYS.has(key)) warn(`Ignoring unknown setting "${key}" in ${ADDON_SETTINGS_FILE}`);
  }
  if (record.hiddenNativeModels !== undefined) {
    const ids = modelIds(record.hiddenNativeModels);
    if (ids) settings.hiddenNativeModels = ids;
    else warn(`hiddenNativeModels in ${ADDON_SETTINGS_FILE} must be an array of model IDs; ignoring it`);
  }
  if (record.subagentTierMap !== undefined) {
    const value = record.subagentTierMap;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [tier, target] of Object.entries(value as Record<string, unknown>)) {
        if (!(SUBAGENT_TIERS as readonly string[]).includes(tier)) {
          warn(`Ignoring unknown tier "${tier}" in subagentTierMap; use ${SUBAGENT_TIERS.join(', ')}`);
        } else if (typeof target === 'string' && target.trim() && target.length <= 256) {
          settings.subagentTierMap[tier as SubagentTier] = target.trim();
        } else {
          warn(`subagentTierMap.${tier} must be the saved name of a custom model; ignoring it`);
        }
      }
    } else warn(`subagentTierMap in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  return settings;
}

/** Read the settings file; a missing or unreadable file yields the defaults. */
export function readAddonSettings(
  fs: SettingsReader,
  filename: string,
  warn: (message: string) => void = () => {},
): AddonSettings {
  try {
    if (!fs.existsSync(filename)) return defaultAddonSettings();
    return parseAddonSettings(String(fs.readFileSync(filename, 'utf8')), warn);
  } catch (error) {
    warn(`Could not read ${ADDON_SETTINGS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
    return defaultAddonSettings();
  }
}
