"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODEL_ALIAS = exports.SUBAGENT_TIERS = exports.ADDON_SETTINGS_FILE = void 0;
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
/** `@` followed by a letter or digit, then letters, digits, `.`, `_` or `-`. */
exports.MODEL_ALIAS = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A subagent type name such as `browser`: letters, digits, `.`, `_` or `-`. */
const SUBAGENT_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KNOWN_KEYS = new Set([
    'hiddenNativeModels',
    'subagentTierMap',
    'subagentTypeMap',
    'modelAliases',
    'nativeOverflowModel',
]);
function defaultAddonSettings() {
    return { hiddenNativeModels: [], subagentTierMap: {}, subagentTypeMap: {}, modelAliases: {} };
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
    if (record.subagentTypeMap !== undefined) {
        const value = record.subagentTypeMap;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            for (const [type, target] of Object.entries(value)) {
                if (!SUBAGENT_TYPE.test(type)) {
                    warn(`Ignoring subagent type "${type}" in subagentTypeMap; use letters, digits, ".", "_" or "-"`);
                }
                else if (typeof target === 'string' && target.trim() && target.length <= 256) {
                    const trimmed = target.trim();
                    settings.subagentTypeMap[type.toLowerCase()] = trimmed.toLowerCase() === 'inherit' ? 'inherit' : trimmed;
                }
                else {
                    warn(`subagentTypeMap.${type} must be "inherit" or the saved name or @alias of a custom model; ignoring it`);
                }
            }
        }
        else
            warn(`subagentTypeMap in ${exports.ADDON_SETTINGS_FILE} must be an object; ignoring it`);
    }
    if (record.modelAliases !== undefined) {
        const value = record.modelAliases;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            for (const [alias, target] of Object.entries(value)) {
                if (!exports.MODEL_ALIAS.test(alias)) {
                    warn(`Ignoring alias "${alias}" in modelAliases; start it with @ and use letters, digits, ".", "_" or "-"`);
                }
                else if (typeof target === 'string' &&
                    target.trim() &&
                    !target.trim().startsWith('@') &&
                    target.length <= 256) {
                    settings.modelAliases[alias] = target.trim();
                }
                else {
                    warn(`modelAliases.${alias} must be the saved name of a custom model; ignoring it`);
                }
            }
        }
        else
            warn(`modelAliases in ${exports.ADDON_SETTINGS_FILE} must be an object; ignoring it`);
    }
    if (record.nativeOverflowModel !== undefined) {
        const value = record.nativeOverflowModel;
        if (typeof value === 'string' && value.trim() && value.length <= 256)
            settings.nativeOverflowModel = value.trim();
        else
            warn(`nativeOverflowModel must be the saved name or @alias of a custom model; ignoring it`);
    }
    return settings;
}
/** Read the settings file; a missing or unreadable file yields the defaults. */
const lastRead = new Map();
function readAddonSettings(fs, filename, warn = () => { }) {
    try {
        if (!fs.existsSync(filename))
            return defaultAddonSettings();
        const text = String(fs.readFileSync(filename, 'utf8'));
        // The proxy reads the file per request; parse and warn again only after it changed.
        const cached = lastRead.get(filename);
        if (cached?.text === text)
            return cached.settings;
        const settings = parseAddonSettings(text, warn);
        lastRead.set(filename, { text, settings });
        return settings;
    }
    catch (error) {
        warn(`Could not read ${exports.ADDON_SETTINGS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
        return defaultAddonSettings();
    }
}
//# sourceMappingURL=addonSettings.js.map