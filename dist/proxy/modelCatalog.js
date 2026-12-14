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
/** AICode wraps the same role flag in its experiment configuration. */
function mergeAICodeOrchestratorModelRoles(upstream, roles) {
    if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
        return { changed: false, payload: upstream };
    }
    const root = upstream;
    const configKey = 'experiment_config' in root ? 'experiment_config' : 'experimentConfig';
    const raw = root[configKey];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { changed: false, payload: upstream };
    }
    const config = raw;
    const flagsKey = 'experiment_flags' in config ? 'experiment_flags' : 'experimentFlags';
    const merged = mergeOrchestratorModelRoles({ flags: config[flagsKey] }, roles);
    if (!merged.changed)
        return { changed: false, payload: upstream };
    return {
        changed: true,
        payload: { ...root, [configKey]: { ...config, [flagsKey]: merged.payload.flags } },
    };
}
/**
 * Append opted-in custom catalog IDs to the `orchestrator-model-roles` flag in a
 * Cloud Code `ListExperimentsResponse` without touching any other flag or order.
 */
function mergeOrchestratorModelRoles(upstream, roles) {
    if (!roles.orchestrators.length && !roles.executors.length)
        return { changed: false, payload: upstream };
    if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
        return { changed: false, payload: upstream };
    }
    const root = upstream;
    if (!Array.isArray(root.flags))
        return { changed: false, payload: upstream };
    const flagIndex = root.flags.findIndex((entry) => Boolean(entry) &&
        typeof entry === 'object' &&
        !Array.isArray(entry) &&
        entry.name === 'orchestrator-model-roles');
    if (flagIndex < 0)
        return { changed: false, payload: upstream };
    const flag = root.flags[flagIndex];
    const valueKey = typeof flag.stringValue === 'string'
        ? 'stringValue'
        : typeof flag.string_value === 'string'
            ? 'string_value'
            : null;
    if (!valueKey)
        return { changed: false, payload: upstream };
    let decoded;
    try {
        decoded = JSON.parse(flag[valueKey]);
    }
    catch {
        return { changed: false, payload: upstream };
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        return { changed: false, payload: upstream };
    }
    const roleMap = decoded;
    if (!Array.isArray(roleMap.orchestrators) || !Array.isArray(roleMap.executors)) {
        return { changed: false, payload: upstream };
    }
    const appendUnique = (existing, additions) => {
        const seen = new Set(existing);
        const next = [...existing];
        let added = false;
        for (const id of additions) {
            if (!id || seen.has(id))
                continue;
            seen.add(id);
            next.push(id);
            added = true;
        }
        return { next, added };
    };
    const orchestrators = appendUnique(roleMap.orchestrators, roles.orchestrators);
    const executors = appendUnique(roleMap.executors, roles.executors);
    if (!orchestrators.added && !executors.added)
        return { changed: false, payload: upstream };
    const updatedFlag = {
        ...flag,
        [valueKey]: JSON.stringify({
            ...roleMap,
            orchestrators: orchestrators.next,
            executors: executors.next,
        }),
    };
    return {
        changed: true,
        payload: {
            ...root,
            flags: root.flags.map((entry, index) => (index === flagIndex ? updatedFlag : entry)),
        },
    };
}
/**
 * Remove hidden native model IDs from the picker groups only. Their catalog entries
 * and role flags stay, so routing and conversations that already use them keep
 * working (#122). A group emptied by hiding is dropped; custom IDs are never hidden.
 */
function hideNativeModelIds(sorts, hidden, custom) {
    return sorts.map((sort) => {
        if (!sort || typeof sort !== 'object' || !Array.isArray(sort.groups))
            return sort;
        const original = sort;
        const groups = original.groups.flatMap((group) => {
            if (!group || typeof group !== 'object')
                return [group];
            const entry = group;
            if (!Array.isArray(entry.modelIds))
                return [group];
            const ids = entry.modelIds.filter((id) => typeof id !== 'string' || custom.has(id) || !hidden.has(id));
            if (ids.length === entry.modelIds.length)
                return [group];
            return ids.length ? [{ ...entry, modelIds: ids }] : [];
        });
        return { ...original, groups };
    });
}
/** Preserve native metadata while advertising only configured custom models in every response shape. */
function mergeCloudCodeCatalog(upstream, entries, hiddenNativeIds = []) {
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
    const ids = [...new Set(entries.map((entry) => entry.slug))];
    if (hiddenNativeIds.length && Array.isArray(result.agentModelSorts))
        result.agentModelSorts = hideNativeModelIds(result.agentModelSorts, new Set(hiddenNativeIds), new Set(ids));
    if (!entries.length)
        return result;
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