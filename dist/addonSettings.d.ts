/**
 * Addon-wide settings that do not belong to a single custom model.
 *
 * The file is optional and lives beside `custom_models.json`. Every setting is
 * off when it is missing, so an absent or empty file changes nothing.
 */
export declare const ADDON_SETTINGS_FILE = "addon_settings.json";
export declare const SUBAGENT_TIERS: readonly ["inherit", "flash_lite", "flash", "pro"];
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
export declare function defaultAddonSettings(): AddonSettings;
/** Parse the settings text. Invalid entries are reported and ignored, never guessed. */
export declare function parseAddonSettings(text: string, warn?: (message: string) => void): AddonSettings;
/** Read the settings file; a missing or unreadable file yields the defaults. */
export declare function readAddonSettings(fs: SettingsReader, filename: string, warn?: (message: string) => void): AddonSettings;
export {};
//# sourceMappingURL=addonSettings.d.ts.map