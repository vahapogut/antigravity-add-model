import type { CustomModel } from '../proxy';
/** Resolve saved names first; ambiguous aliases and disabled entries never select another model. */
export declare function resolveConfiguredSubagentModel(models: CustomModel[], selector: string, aliases?: Readonly<Record<string, string>>): CustomModel | undefined;
//# sourceMappingURL=subagentModels.d.ts.map