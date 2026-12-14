"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SUBAGENT_TIERS = exports.ADDON_SETTINGS_FILE = void 0;
exports.defaultAddonSettings = defaultAddonSettings;
exports.parseAddonSettings = parseAddonSettings;
exports.readAddonSettings = readAddonSettings;
/**
 * Addon-wide settings that do not belong to a single custom model.
 *
 * The file is optional and lives beside `custom_models.json`. Every setting is
 * off when it is missing, so an absent or empty file changes nothing.
 */
exports.ADDON_SETTINGS_FILE = 'addon_settings.json';
exports.SUBAGENT_TIERS = ['inherit', 'flash_lite', 'flash', 'pro'];
const KNOWN_KEYS = new Set(['hiddenNativeModels', 'subagentTierMap']);
function defaultAddonSettings() {
    return { hiddenNativeModels: [], subagentTierMap: {} };
}
function modelIds(value) {
    if (!Array.isArray(value))
        return undefined;
    const ids = [];
    for (const item of value) {
        if (typeof item !== 'string')
            return undefined;
        const id = item.trim().replace(/^models\//, '');
        if (!id || id.length > 256)
            return undefined;
        ids.push(id);
    }
    return [...new Set(ids)];
}
/** Parse the settings text. Invalid entries are reported and ignored, never guessed. */
function parseAddonSettings(text, warn = () => { }) {
    const settings = defaultAddonSettings();
    let raw;
    try {
        raw = JSON.parse(text.replace(/^﻿/, ''));
    }
    catch {
        warn(`${exports.ADDON_SETTINGS_FILE} is not valid JSON; using the defaults`);
        return settings;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        warn(`${exports.ADDON_SETTINGS_FILE} must contain a JSON object; using the defaults`);
        return settings;
    }
    const record = raw;
    for (const key of Object.keys(record)) {
        if (!KNOWN_KEYS.has(key))
            warn(`Ignoring unknown setting "${key}" in ${exports.ADDON_SETTINGS_FILE}`);
    }
    if (record.hiddenNativeModels !== undefined) {
        const ids = modelIds(record.hiddenNativeModels);
        if (ids)
            settings.hiddenNativeModels = ids;
        else
            warn(`hiddenNativeModels in ${exports.ADDON_SETTINGS_FILE} must be an array of model IDs; ignoring it`);
    }
    if (record.subagentTierMap !== undefined) {
        const value = record.subagentTierMap;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            for (const [tier, target] of Object.entries(value)) {
                if (!exports.SUBAGENT_TIERS.includes(tier)) {
                    warn(`Ignoring unknown tier "${tier}" in subagentTierMap; use ${exports.SUBAGENT_TIERS.join(', ')}`);
                }
                else if (typeof target === 'string' && target.trim() && target.length <= 256) {
                    settings.subagentTierMap[tier] = target.trim();
                }
                else {
                    warn(`subagentTierMap.${tier} must be the saved name of a custom model; ignoring it`);
                }
            }
        }
        else
            warn(`subagentTierMap in ${exports.ADDON_SETTINGS_FILE} must be an object; ignoring it`);
    }
    return settings;
}
/** Read the settings file; a missing or unreadable file yields the defaults. */
function readAddonSettings(fs, filename, warn = () => { }) {
    try {
        if (!fs.existsSync(filename))
            return defaultAddonSettings();
        return parseAddonSettings(String(fs.readFileSync(filename, 'utf8')), warn);
    }
    catch (error) {
        warn(`Could not read ${exports.ADDON_SETTINGS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
        return defaultAddonSettings();
    }
}
//# sourceMappingURL=addonSettings.js.map