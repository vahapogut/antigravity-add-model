"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.effortEntryId = exports.effortGroupKey = exports.EFFORT_THINKING_LEVEL = void 0;
exports.legacyModelSlug = legacyModelSlug;
exports.localModelSlug = localModelSlug;
exports.catalogModelSlug = catalogModelSlug;
exports.effortGroupConflicts = effortGroupConflicts;
exports.matchesModelSlug = matchesModelSlug;
exports.fallbackModelDisplayName = fallbackModelDisplayName;
exports.catalogDisplayNames = catalogDisplayNames;
exports.mergeAICodeOrchestratorModelRoles = mergeAICodeOrchestratorModelRoles;
exports.mergeOrchestratorModelRoles = mergeOrchestratorModelRoles;
exports.mergeCloudCodeCatalog = mergeCloudCodeCatalog;
exports.withEffortGroups = withEffortGroups;
const node_crypto_1 = require("node:crypto");
exports.EFFORT_THINKING_LEVEL = { low: 1, medium: 2, high: 3, xhigh: 100 };
const slugPart = (value) => value
    .replace(/^models\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
function legacyModelSlug(model) {
    return 'custom-' + slugPart(model.externalModelName || model.name);
}
/** An always-available routing alias tied to the saved model, including its effort settings. */
function localModelSlug(model) {
    return `custom-${slugPart(model.name)}-${(0, node_crypto_1.createHash)('sha256').update(model.name).digest('hex').slice(0, 12)}`;
}
/** Picker row key of an effort group. The `custom-` prefix keeps it apart from native IDs. */
const effortGroupKey = (group) => `custom-${group.id}`;
exports.effortGroupKey = effortGroupKey;
/** Catalog ID of one effort level inside a group. */
const effortEntryId = (group) => `${(0, exports.effortGroupKey)(group)}-${group.suffix}`;
exports.effortEntryId = effortEntryId;
const effortGroupIds = (models) => new Set(models.flatMap((item) => (item.effortGroup ? [(0, exports.effortGroupKey)(item.effortGroup), (0, exports.effortEntryId)(item.effortGroup)] : [])));
function catalogModelSlug(model, models) {
    if (model.effortGroup)
        return (0, exports.effortEntryId)(model.effortGroup);
    const legacy = legacyModelSlug(model);
    return models.filter((item) => !item.effortGroup && legacyModelSlug(item) === legacy).length === 1 &&
        !effortGroupIds(models).has(legacy) &&
        !models.some((item) => item.name !== model.name && localModelSlug(item) === legacy)
        ? legacy
        : localModelSlug(model);
}
/**
 * Effort-group IDs that two saved models would share, or that equal another model's catalog ID.
 * Each conflict names the models involved so callers can reject the list or drop those groups.
 */
function effortGroupConflicts(models) {
    const conflicts = [];
    const owners = new Map();
    for (const model of models) {
        if (model.effortGroup)
            owners.set((0, exports.effortEntryId)(model.effortGroup), [...(owners.get((0, exports.effortEntryId)(model.effortGroup)) || []), model.name]);
    }
    for (const [id, names] of owners) {
        if (names.length > 1)
            conflicts.push({ names, error: `effortGroup ${id} is used by more than one model: ${names.join(', ')}` });
    }
    for (const model of models) {
        if (!model.effortGroup)
            continue;
        const ids = [(0, exports.effortGroupKey)(model.effortGroup), (0, exports.effortEntryId)(model.effortGroup)];
        const other = models.find((item) => item.name !== model.name &&
            (ids.includes(localModelSlug(item)) || (!item.effortGroup && ids.includes(legacyModelSlug(item)))));
        if (other)
            conflicts.push({ names: [model.name], error: `effortGroup ${ids[1]} of ${model.name} equals the catalog ID of ${other.name}` });
    }
    return conflicts;
}
function matchesModelSlug(model, value, models) {
    const id = value.replace(/^models\//, '');
    return id === localModelSlug(model) || id === catalogModelSlug(model, models);
}
function fallbackModelDisplayName(model) {
    if (model.effortGroup)
        return `${model.effortGroup.displayName} (${model.effortGroup.label})`;
    const display = typeof model.displayName === 'string' ? model.displayName.trim() : '';
    if (display)
        return display;
    const external = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
    if (external)
        return external;
    return (String(model.name || '')
        .replace(/^models\//, '')
        .trim() || String(model.name || ''));
}
/** The native IDE resolves sorted options by label, so display labels must also be unique. */
function catalogDisplayNames(models, upstream = {}) {
    const used = new Set();
    if (upstream && typeof upstream === 'object') {
        for (const key of ['models', 'availableModels', 'available_models']) {
            const collection = upstream[key];
            if (!collection || typeof collection !== 'object')
                continue;
            for (const entry of Object.values(collection)) {
                if (typeof entry?.displayName === 'string')
                    used.add(entry.displayName);
            }
        }
    }
    const counts = new Map();
    for (const model of models) {
        const label = fallbackModelDisplayName(model);
        counts.set(label, (counts.get(label) || 0) + 1);
    }
    const labels = new Map();
    for (const model of [...models].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        const base = fallbackModelDisplayName(model);
        let label = base;
        if (counts.get(base) > 1 || used.has(label))
            label = `${base} (${model.name.replace(/^models\//, '')})`;
        let suffix = 2;
        while (used.has(label))
            label = `${base} (${model.name.replace(/^models\//, '')} #${suffix++})`;
        used.add(label);
        labels.set(model.name, label);
    }
    return labels;
}
const ORCHESTRATOR_ROLES_FLAG = 'orchestrator-model-roles';
/** AICode's fetchConfig wraps the same flags in an experiment config. */
function mergeAICodeOrchestratorModelRoles(upstream, roles) {
    if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
        return { changed: false, payload: upstream };
    }
    const root = upstream;
    const configKey = 'experiment_config' in root ? 'experiment_config' : 'experimentConfig';
    const experimentConfig = root[configKey] ?? {};
    if (typeof experimentConfig !== 'object' || Array.isArray(experimentConfig)) {
        return { changed: false, payload: upstream };
    }
    const config = experimentConfig;
    const flagsKey = 'experiment_flags' in config || (configKey === 'experiment_config' && !('experimentFlags' in config))
        ? 'experiment_flags'
        : 'experimentFlags';
    const merged = mergeOrchestratorModelRoles({ flags: config[flagsKey] }, roles);
    if (!merged.changed)
        return { changed: false, payload: upstream };
    const { flags } = merged.payload;
    return {
        changed: true,
        payload: { ...root, [configKey]: { ...config, [flagsKey]: flags } },
    };
}
/**
 * Advertise local roles on every successful experiment refresh. If the server
 * omits the role flag, supply it from saved models so the picker still has them.
 */
function mergeOrchestratorModelRoles(upstream, roles) {
    if (!roles.orchestrators.length && !roles.executors.length)
        return { changed: false, payload: upstream };
    if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
        return { changed: false, payload: upstream };
    }
    const root = upstream;
    const flags = Array.isArray(root.flags) ? root.flags : [];
    if (root.flags != null && !Array.isArray(root.flags))
        return { changed: false, payload: upstream };
    const flagIndex = flags.findIndex((entry) => Boolean(entry) &&
        typeof entry === 'object' &&
        !Array.isArray(entry) &&
        entry.name === ORCHESTRATOR_ROLES_FLAG);
    const flag = flags[flagIndex];
    const valueKey = typeof flag?.stringValue === 'string'
        ? 'stringValue'
        : typeof flag?.string_value === 'string'
            ? 'string_value'
            : null;
    let roleMap = {};
    if (flag && valueKey) {
        try {
            const decoded = JSON.parse(flag[valueKey]);
            if (decoded && typeof decoded === 'object' && !Array.isArray(decoded))
                roleMap = decoded;
        }
        catch {
            // A malformed value must not erase the locally configured roles.
        }
    }
    const nativeOrchestrators = Array.isArray(roleMap.orchestrators) ? roleMap.orchestrators : [];
    const nativeExecutors = Array.isArray(roleMap.executors) ? roleMap.executors : [];
    if (Array.isArray(roleMap.orchestrators) &&
        Array.isArray(roleMap.executors) &&
        roles.orchestrators.every((id) => nativeOrchestrators.includes(id)) &&
        roles.executors.every((id) => nativeExecutors.includes(id))) {
        return { changed: false, payload: upstream };
    }
    const appendUnique = (existing, additions) => [
        ...existing,
        ...new Set(additions.filter((id) => id && !existing.includes(id))),
    ];
    const updatedFlag = {
        // When a server supplies a non-string flag, replace it rather than mixing
        // two protobuf value types in the same flag.
        ...(valueKey ? flag : { name: ORCHESTRATOR_ROLES_FLAG }),
        [valueKey ?? 'stringValue']: JSON.stringify({
            ...roleMap,
            orchestrators: appendUnique(nativeOrchestrators, roles.orchestrators),
            executors: appendUnique(nativeExecutors, roles.executors),
        }),
    };
    return {
        changed: true,
        payload: {
            ...root,
            flags: flagIndex < 0
                ? [...flags, updatedFlag]
                : flags.map((entry, index) => (index === flagIndex ? updatedFlag : entry)),
        },
    };
}
/** Preserve native metadata while advertising only configured custom models in every response shape. */
function mergeCloudCodeCatalog(upstream, entries) {
    const result = upstream && typeof upstream === 'object' && !Array.isArray(upstream)
        ? { ...upstream }
        : {};
    let merged = false;
    for (const key of ['models', 'availableModels', 'available_models']) {
        const value = result[key];
        if (Array.isArray(value)) {
            const customNames = new Set(entries.map((entry) => entry.listEntry.name));
            result[key] = [
                ...entries.map((entry) => ({ ...entry.listEntry })),
                ...value.filter((item) => !customNames.has(item?.name)),
            ];
            merged = true;
        }
        else if (value && typeof value === 'object') {
            result[key] = {
                ...value,
                ...Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }])),
            };
            merged = true;
        }
    }
    if (!merged)
        result.models = Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }]));
    if (!entries.length)
        return result;
    const ids = [...new Set(entries.map((entry) => entry.slug))];
    const sorts = Array.isArray(result.agentModelSorts) ? result.agentModelSorts : [];
    let attached = false;
    result.agentModelSorts = sorts.map((sort) => {
        if (!sort || typeof sort !== 'object' || !Array.isArray(sort.groups))
            return sort;
        return {
            ...sort,
            groups: sort.groups.map((group) => {
                if (!group || typeof group !== 'object')
                    return group;
                const original = group;
                if (!Array.isArray(original.modelIds))
                    return group;
                attached = true;
                return { ...original, modelIds: [...new Set([...original.modelIds, ...ids])] };
            }),
        };
    });
    if (!attached)
        result.agentModelSorts.push({ displayName: 'Custom models', groups: [{ modelIds: ids }] });
    return result;
}
/** Declare the picker rows whose entries differ only by thinking level, mirroring native `groupedModels`. */
function withEffortGroups(catalog, models) {
    var _a;
    const groups = {};
    for (const model of models) {
        const group = model.effortGroup;
        if (!group)
            continue;
        const entry = (groups[_a = (0, exports.effortGroupKey)(group)] ?? (groups[_a] = { displayName: group.displayName, supportedThinkingLevels: [] }));
        entry.supportedThinkingLevels.push({ thinkingSuffix: group.suffix, thinkingDisplayName: group.label });
    }
    const order = Object.keys(exports.EFFORT_THINKING_LEVEL);
    for (const entry of Object.values(groups))
        entry.supportedThinkingLevels.sort((a, b) => order.indexOf(a.thinkingSuffix) - order.indexOf(b.thinkingSuffix));
    if (!Object.keys(groups).length)
        return catalog;
    const existing = catalog.groupedModels && typeof catalog.groupedModels === 'object' ? catalog.groupedModels : {};
    return { ...catalog, groupedModels: { ...existing, ...groups } };
}
//# sourceMappingURL=modelCatalog.js.map