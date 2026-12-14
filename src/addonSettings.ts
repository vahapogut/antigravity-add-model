/**
 * Addon-wide settings that do not belong to a single custom model.
 *
 * The file is optional and lives beside `custom_models.json`. Every setting is
 * off when it is missing, so an absent or empty file changes nothing.
 */
export const ADDON_SETTINGS_FILE = 'addon_settings.json';

export interface AddonSettings {
  /** Native model IDs removed from the picker groups (`agentModelSorts`). */
  hiddenNativeModels: string[];
}

interface SettingsReader {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}

const KNOWN_KEYS = new Set(['hiddenNativeModels']);

export function defaultAddonSettings(): AddonSettings {
  return { hiddenNativeModels: [] };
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
