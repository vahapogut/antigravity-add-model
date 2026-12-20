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
    /**
     * Targets for subagent types (the `TypeName` of `invoke_subagent`, such as `browser`), keyed in
     * lower case. A value is `inherit` (the parent's custom model) or a saved name or `@` alias.
     */
    subagentTypeMap: Record<string, string>;
    /** `@name` aliases for saved custom model names, accepted by subagents and delegation. */
    modelAliases: Record<string, string>;
    /** Saved name or `@` alias that takes native generation requests after a Google quota error. */
    nativeOverflowModel?: string;
}
/** `@` followed by a letter or digit, then letters, digits, `.`, `_` or `-`. */
export declare const MODEL_ALIAS: RegExp;
interface SettingsReader {
    existsSync(path: string): boolean;
    readFileSync(path: string, encoding: 'utf8'): string;
}
export declare function defaultAddonSettings(): AddonSettings;
/** Parse the settings text. Invalid entries are reported and ignored, never guessed. */
export declare function parseAddonSettings(text: string, warn?: (message: string) => void): AddonSettings;
export declare function readAddonSettings(fs: SettingsReader, filename: string, warn?: (message: string) => void): AddonSettings;
export {};
//# sourceMappingURL=addonSettings.d.ts.map