"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Independent sandbox-safe preload; deployment appends this module beside the settings preload. */
const electron_1 = require("electron");
window.addEventListener('DOMContentLoaded', () => {
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const composerSelector = '[data-testid="agent-input-box"], .no-focus-agent-input, ' +
        '[role="combobox"][contenteditable="true"][aria-label="Message input"], ' +
        '[role="combobox"][contenteditable="true"][aria-label="Entrada de mensaje"]';
    const triggerSelector = '[data-testid="model-selector-trigger"], button[aria-label*="Select model" i], ' +
        'button[aria-label*="Choose model" i], button[aria-label*="Switch model" i], ' +
        'button[aria-label*="Seleccionar modelo" i], button[aria-label*="Elegir modelo" i], ' +
        'button[aria-label*="Cambiar modelo" i]';
    const states = new Map();
    const toolbarParents = new Set();
    const style = document.createElement('style');
    style.textContent =
        '[data-agy-context-toolbar]:has(> [data-agy-context-ring]){display:inline-flex!important;align-items:center;gap:4px;max-width:100%}' +
            '[data-agy-context-toolbar]>[data-testid="model-selector-trigger"]{min-width:0;flex:0 1 auto}' +
            '[data-agy-context-ring]{border-radius:50%;transition:background .15s ease}' +
            '[data-agy-context-ring]:hover,[data-agy-context-ring]:focus-visible{background:rgba(255,255,255,.1);outline:none}' +
            '[data-agy-quota-ring]{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:transparent;color:rgba(255,255,255,.85);cursor:help;transition:background .15s ease,color .15s ease,opacity .15s ease}' +
            '[data-agy-quota-ring]:hover,[data-agy-quota-ring]:focus-visible{background:rgba(255,255,255,.1);outline:none}' +
            '[data-agy-quota-ring][data-state="external"],[data-agy-quota-ring][data-state="unavailable"]{opacity:.45}' +
            '[data-agy-quota-tooltip]{position:fixed;z-index:2147483000;width:340px;max-width:calc(100vw - 24px);padding:12px;border:1px solid rgba(255,255,255,.08);border-radius:12px;background:rgba(28,28,30,.98);box-shadow:0 12px 36px rgba(0,0,0,.55);color:#e4e4e7;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-align:left;user-select:none}' +
            '[data-agy-quota-tooltip][hidden]{display:none}' +
            '[data-agy-quota-tooltip] .agy-quota-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}' +
            '[data-agy-quota-tooltip] .agy-quota-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:700;color:#fff}' +
            '[data-agy-quota-tooltip] .agy-quota-tag{padding:2px 6px;border-radius:5px;background:#3f3f46;color:#d4d4d8;font-size:10px;font-weight:600}' +
            '[data-agy-quota-tooltip] .agy-quota-note{margin:0 0 8px;color:#a1a1aa;font-size:11px}' +
            '[data-agy-quota-tooltip] .agy-quota-section{margin:0 0 10px}' +
            '[data-agy-quota-tooltip] .agy-quota-section-title{margin-bottom:3px;color:#a1a1aa;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}' +
            '[data-agy-quota-tooltip] .agy-quota-value{color:#fff;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}' +
            '[data-agy-quota-tooltip] .agy-quota-detail{color:#a1a1aa;font-size:10px}' +
            '[data-agy-quota-tooltip] .agy-quota-row{margin:0 0 8px}' +
            '[data-agy-quota-tooltip] .agy-quota-row[data-disabled="true"]{opacity:.45}' +
            '[data-agy-quota-tooltip] .agy-quota-row[data-disabled="true"] .agy-quota-track{background:#27272a}' +
            '[data-agy-quota-tooltip] .agy-quota-row-head{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:#d4d4d8}' +
            '[data-agy-quota-tooltip] .agy-quota-row-head b{color:#fff;font-weight:600;font-variant-numeric:tabular-nums}' +
            '[data-agy-quota-tooltip] .agy-quota-track{height:6px;margin:4px 0 3px;border-radius:999px;background:#3f3f46;overflow:hidden}' +
            '[data-agy-quota-tooltip] .agy-quota-fill{height:100%;border-radius:999px;background:#10b981}' +
            '[data-agy-quota-tooltip] .agy-quota-fill[data-tone="warn"]{background:#f59e0b}' +
            '[data-agy-quota-tooltip] .agy-quota-fill[data-tone="critical"]{background:#ef4444}' +
            '[data-agy-quota-tooltip] .agy-quota-fill[data-tone="none"]{background:#71717a}' +
            '[data-agy-quota-tooltip] .agy-quota-reset{font-size:10px;color:#a1a1aa}' +
            '[data-agy-quota-tooltip] .agy-quota-account{margin:8px 0 0;padding-top:8px;border-top:1px solid rgba(255,255,255,.08)}' +
            '[data-agy-quota-tooltip] .agy-quota-account-head{display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:600;color:#e4e4e7;margin-bottom:4px}' +
            '[data-agy-quota-tooltip] .agy-quota-account-state{font-weight:400;color:#a1a1aa}' +
            '[data-agy-quota-tooltip] .agy-quota-account-row{display:flex;justify-content:space-between;gap:8px;font-size:10px;color:#a1a1aa}' +
            '[data-agy-quota-tooltip] .agy-quota-footer{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08);font-size:10px;color:#a1a1aa}';
    document.head.append(style);
    const limits = new Map();
    let stopped = false;
    let debounce;
    let customNames = [];
    let namesAt = 0;
    let namesPending = false;
    const quotaCache = new Map();
    const quotaPending = new Map();
    let tooltip;
    let tooltipOwner;
    const make = (tag, className, content) => {
        const created = document.createElement(tag);
        if (className)
            created.className = className;
        if (content !== undefined)
            created.textContent = content;
        return created;
    };
    function quotaTtl(data) {
        return data.kind === 'unavailable' ? 15000 : 45000;
    }
    function quotaWindow(value) {
        if (!value || typeof value !== 'object')
            return undefined;
        const source = value;
        const remaining = typeof source.remaining === 'number' && Number.isFinite(source.remaining) && source.remaining >= 0 &&
            source.remaining <= 1
            ? source.remaining
            : undefined;
        const resetAt = typeof source.resetAt === 'number' && Number.isFinite(source.resetAt) && source.resetAt > 0
            ? source.resetAt
            : undefined;
        return remaining === undefined && resetAt === undefined ? undefined : { remaining, resetAt };
    }
    function sanitizeQuota(value) {
        if (!value || typeof value !== 'object')
            return { kind: 'unavailable', reason: 'ipc' };
        const source = value;
        if (source.kind === 'unavailable') {
            return { kind: 'unavailable', reason: typeof source.reason === 'string' ? source.reason : 'ipc' };
        }
        if (source.kind !== 'native' && source.kind !== 'external' && source.kind !== 'pool') {
            return { kind: 'unavailable', reason: 'ipc' };
        }
        const base = {
            fiveHour: quotaWindow(source.fiveHour),
            weekly: quotaWindow(source.weekly),
            measuredAt: typeof source.measuredAt === 'number' && Number.isFinite(source.measuredAt) ? source.measuredAt : undefined,
        };
        if (source.kind === 'pool') {
            const accounts = Array.isArray(source.accounts) ? source.accounts.slice(0, 20) : [];
            return {
                kind: 'pool',
                ...base,
                accounts: accounts.flatMap((entry, index) => {
                    if (!entry || typeof entry !== 'object')
                        return [];
                    const account = entry;
                    return [
                        {
                            id: typeof account.id === 'string' ? account.id : `account-${index}`,
                            label: typeof account.label === 'string' ? account.label : undefined,
                            fiveHour: quotaWindow(account.fiveHour),
                            weekly: quotaWindow(account.weekly),
                            stale: account.stale === true,
                            status: typeof account.status === 'string' ? account.status : 'no-measurement',
                        },
                    ];
                }),
            };
        }
        return { kind: source.kind, ...base };
    }
    function percentText(value) {
        return value && typeof value.remaining === 'number' ? `${Math.round(value.remaining * 100)} %` : '—';
    }
    function countdownText(resetAt) {
        if (!resetAt)
            return '';
        const diff = resetAt - Date.now();
        if (diff <= 0)
            return 'ahora';
        const minutes = Math.ceil(diff / 60000);
        const days = Math.floor(minutes / 1440);
        const hours = Math.floor((minutes % 1440) / 60);
        const mins = minutes % 60;
        if (days > 0)
            return `${days} d ${hours} h`;
        if (hours > 0)
            return `${hours} h ${mins} min`;
        return `${mins} min`;
    }
    function resetText(value) {
        if (!value)
            return 'Sin datos';
        if (!value.resetAt)
            return 'Sin hora de reseteo';
        const countdown = countdownText(value.resetAt);
        return countdown === 'ahora' ? 'Restablece ahora' : `Restablece en ${countdown}`;
    }
    function toneFor(value) {
        if (!value || typeof value.remaining !== 'number')
            return 'none';
        if (value.remaining < 0.1)
            return 'critical';
        if (value.remaining < 0.3)
            return 'warn';
        return 'ok';
    }
    function reasonText(reason) {
        switch (reason) {
            case 'no-client':
                return 'No se encontró el cliente de cuotas de Antigravity.';
            case 'timeout':
                return 'La consulta de cuota tardó demasiado.';
            case 'no-session':
                return 'Inicia sesión en Antigravity para consultar la cuota.';
            case 'no-accounts':
                return 'No hay cuentas de Google configuradas para este modelo.';
            case 'no-measurement':
                return 'Sin medición reciente. Abre el panel de modelos y actualiza las cuotas.';
            case 'ipc':
                return 'No se pudo comunicar con el proceso principal.';
            case 'error':
                return 'No se pudo leer la cuota.';
            default:
                return 'No se pudo consultar la cuota.';
        }
    }
    function statusText(status) {
        const labels = {
            ready: 'Lista',
            cooldown: 'En espera',
            'quota-exhausted': 'Cuota agotada',
            unauthorized: 'Sin autorización',
            forbidden: 'Sin acceso',
            'no-measurement': 'Sin medición',
        };
        return labels[status] || status;
    }
    function measuredText(at) {
        if (!at)
            return '';
        const minutes = Math.floor(Math.max(0, Date.now() - at) / 60000);
        if (minutes < 1)
            return 'Actualizado hace menos de 1 min';
        if (minutes < 60)
            return `Actualizado hace ${minutes} min`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24)
            return `Actualizado hace ${hours} h`;
        return `Actualizado hace ${Math.floor(hours / 24)} d`;
    }
    function requestQuota(modelName, force = false) {
        const key = modelName.trim().toLowerCase();
        const cached = quotaCache.get(key);
        if (!force && cached && Date.now() - cached.at < quotaTtl(cached.data))
            return Promise.resolve(cached.data);
        const running = quotaPending.get(key);
        if (running)
            return running;
        const run = Promise.resolve()
            .then(() => electron_1.ipcRenderer.invoke('storage:get-quota-indicator', { modelName }))
            .then((value) => sanitizeQuota(value))
            .catch(() => ({ kind: 'unavailable', reason: 'ipc' }))
            .then((data) => {
            quotaCache.set(key, { at: Date.now(), data });
            if (quotaCache.size > 30)
                quotaCache.delete(quotaCache.keys().next().value);
            return data;
        })
            .finally(() => quotaPending.delete(key));
        quotaPending.set(key, run);
        return run;
    }
    async function loadQuota(state, force = false) {
        if (stopped || states.get(state.composer) !== state)
            return;
        const key = state.target.key;
        const modelName = state.target.modelName;
        if (!force &&
            state.quota &&
            state.quotaKey === key &&
            Date.now() - (state.quotaAt || 0) < quotaTtl(state.quota))
            return;
        const data = await requestQuota(modelName, force);
        if (stopped || states.get(state.composer) !== state || state.target.key !== key)
            return;
        state.quota = data;
        state.quotaKey = key;
        state.quotaAt = Date.now();
        renderQuota(state);
    }
    const toneStroke = {
        ok: '#10b981',
        warn: '#f59e0b',
        critical: '#ef4444',
        none: undefined,
    };
    function ringSvg(glyph, fraction, stroke) {
        const filled = typeof fraction === 'number' ? Math.max(0, Math.min(1, fraction)) : undefined;
        const arc = filled === undefined
            ? ''
            : `<circle cx="12" cy="12" r="9" fill="none" stroke="${stroke || 'currentColor'}" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="56.55" stroke-dashoffset="${(56.55 * (1 - filled)).toFixed(2)}" transform="rotate(-90 12 12)"/>`;
        const size = glyph.length >= 4 ? 6.5 : glyph.length === 3 ? 7.5 : glyph.length === 2 ? 8.5 : 10;
        return `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" opacity=".2"/>${arc}<text x="12" y="${(12 + size * 0.36).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="700" fill="currentColor">${glyph}</text></svg>`;
    }
    function renderQuotaRing(button, quotaState, id, glyph, value) {
        const measured = quotaState === 'native' || quotaState === 'pool';
        const tone = measured ? toneFor(value) : 'none';
        const fraction = measured && typeof value?.remaining === 'number' ? value.remaining : undefined;
        const svg = ringSvg(glyph, fraction, toneStroke[tone]);
        if (button.innerHTML !== svg)
            button.innerHTML = svg;
        button.dataset.state = quotaState;
        button.dataset.tone = tone;
        button.dataset.window = id;
        const label = id === 'fiveHour' ? 'Límite de 5 horas' : 'Límite semanal';
        const remaining = measured && typeof value?.remaining === 'number'
            ? `${Math.round(value.remaining * 100)} % restante`
            : measured
                ? 'sin datos'
                : quotaState === 'external'
                    ? 'modelo externo, no consume cuota'
                    : 'sin datos';
        button.setAttribute('aria-label', `${label}: ${remaining}${measured && value?.resetAt ? `, ${resetText(value).toLowerCase()}` : ''}`);
    }
    function renderQuota(state) {
        const { ring, five, weekly } = state;
        if (!ring.isConnected) {
            five.remove();
            weekly.remove();
            return;
        }
        if (ring.nextElementSibling !== five)
            ring.insertAdjacentElement('afterend', five);
        if (five.nextElementSibling !== weekly)
            five.insertAdjacentElement('afterend', weekly);
        const quota = state.quota;
        const quotaState = !quota ? 'unavailable' : quota.kind;
        const measured = quotaState === 'native' || quotaState === 'pool';
        const data = quota && quota.kind !== 'unavailable' ? quota : undefined;
        renderQuotaRing(five, quotaState, 'fiveHour', '5', measured ? data?.fiveHour : undefined);
        renderQuotaRing(weekly, quotaState, 'weekly', 'W', measured ? data?.weekly : undefined);
        if (tooltipOwner && (tooltipOwner === ring || tooltipOwner === five || tooltipOwner === weekly))
            renderTooltip(state);
    }
    function ensureTooltip() {
        if (tooltip)
            return tooltip;
        tooltip = document.createElement('div');
        tooltip.dataset.agyQuotaTooltip = '';
        tooltip.setAttribute('role', 'tooltip');
        tooltip.hidden = true;
        document.body.append(tooltip);
        return tooltip;
    }
    function appendRow(container, label, value, disabled = false) {
        const row = make('div', 'agy-quota-row');
        if (disabled)
            row.dataset.disabled = 'true';
        const head = make('div', 'agy-quota-row-head');
        const amount = disabled
            ? 'No aplica'
            : value && typeof value.remaining === 'number'
                ? `${Math.round(value.remaining * 100)} % restante`
                : '—';
        head.append(make('span', '', label), make('b', '', amount));
        const track = make('div', 'agy-quota-track');
        const fill = make('div', 'agy-quota-fill');
        fill.dataset.tone = disabled ? 'none' : toneFor(value);
        // A disabled window is a full grey bar: it must never look like fuel left.
        fill.style.width = disabled
            ? '100%'
            : `${typeof value?.remaining === 'number' ? Math.round(value.remaining * 100) : 0}%`;
        track.append(fill);
        row.append(head, track, make('div', 'agy-quota-reset', disabled ? 'No consume esta cuota' : resetText(value)));
        container.append(row);
    }
    function accountRow(label, value) {
        const row = make('div', 'agy-quota-account-row');
        row.append(make('span', '', label), make('span', '', value ? percentText(value) : 'Sin datos'));
        return row;
    }
    function appendContext(container, state) {
        const usage = state.usage;
        const counted = (usage?.source === 'measured' || usage?.source === 'estimated') &&
            typeof usage.currentTokens === 'number' &&
            Number.isFinite(usage.currentTokens);
        const count = counted ? usage.currentTokens : undefined;
        const limit = count !== undefined && usage?.maxTokens && usage.maxTokens > 0 ? usage.maxTokens : count !== undefined ? 1000000 : undefined;
        const fraction = count !== undefined && limit ? Math.max(0, Math.min(1, count / limit)) : undefined;
        const block = make('div', 'agy-quota-section');
        block.append(make('div', 'agy-quota-section-title', 'Contexto'));
        if (fraction === undefined) {
            block.append(make('div', 'agy-quota-value', 'Sin datos'));
            block.append(make('div', 'agy-quota-detail', 'No se pudo leer el uso real de esta conversación.'));
            container.append(block);
            return;
        }
        block.append(make('div', 'agy-quota-value', `${Math.round(fraction * 100)} % usado · ${count.toLocaleString('en-US')} de ${limit.toLocaleString('en-US')} tokens`));
        const track = make('div', 'agy-quota-track');
        const fill = make('div', 'agy-quota-fill');
        fill.dataset.tone = 'none';
        fill.style.width = `${Math.round(fraction * 100)}%`;
        track.append(fill);
        block.append(track);
        const details = [
            usage?.source === 'measured' ? 'Medido desde la base local' : 'Estimación del transcript visible',
        ];
        if (usage?.source === 'measured') {
            const parts = [
                ['Entrada', usage.promptTokens],
                ['Caché', usage.cachedTokens],
                ['Salida', usage.outputTokens],
                ['Razonamiento', usage.thinkingTokens],
            ];
            for (const [name, value] of parts) {
                if (typeof value === 'number' && value > 0)
                    details.push(`${name} ${value.toLocaleString('en-US')}`);
            }
        }
        else {
            details.push('el uso real puede ser mayor');
        }
        if (usage?.limitSource === 'configured')
            details.push('límite configurado');
        else if (usage?.limitSource === 'public-catalog')
            details.push('límite del catálogo público');
        else if (!usage?.maxTokens)
            details.push('límite de referencia 1 M');
        block.append(make('div', 'agy-quota-detail', details.join(' · ')));
        const measured = usage?.source === 'measured' ? measuredText(usage.measuredAt) : '';
        if (measured)
            block.append(make('div', 'agy-quota-detail', `Contexto ${measured.toLowerCase()}`));
        container.append(block);
    }
    function renderTooltip(state) {
        if (!tooltip || tooltip.hidden)
            return;
        tooltip.replaceChildren();
        const quota = state.quota;
        const model = state.target.modelName || 'Modelo actual';
        const head = make('div', 'agy-quota-head');
        const title = make('span', 'agy-quota-title', model);
        title.title = model;
        head.append(title);
        const tag = !quota || quota.kind === 'unavailable'
            ? 'Sin datos'
            : quota.kind === 'pool'
                ? `Pool · ${quota.accounts.length} ${quota.accounts.length === 1 ? 'cuenta' : 'cuentas'}`
                : quota.kind === 'external'
                    ? 'Modelo externo'
                    : 'Cuota de Gemini';
        head.append(make('span', 'agy-quota-tag', tag));
        tooltip.append(head);
        appendContext(tooltip, state);
        if (!quota) {
            tooltip.append(make('p', 'agy-quota-note', 'Cuota no disponible.'));
            return;
        }
        if (quota.kind === 'unavailable') {
            tooltip.append(make('p', 'agy-quota-note', reasonText(quota.reason)));
            return;
        }
        const external = quota.kind === 'external';
        if (external) {
            tooltip.append(make('p', 'agy-quota-note', 'Modelo externo: no consume la cuota de Gemini. Las ventanas de cuota están desactivadas.'));
        }
        else {
            tooltip.append(make('p', 'agy-quota-note', 'Consumo restante de cada ventana.'));
        }
        appendRow(tooltip, '5 h', external ? undefined : quota.fiveHour, external);
        appendRow(tooltip, 'Semanal', external ? undefined : quota.weekly, external);
        if (quota.kind === 'pool') {
            for (const account of quota.accounts) {
                const block = make('div', 'agy-quota-account');
                const accountHead = make('div', 'agy-quota-account-head');
                accountHead.append(make('span', '', account.label || account.id), make('span', 'agy-quota-account-state', account.stale ? 'Sin medición reciente' : statusText(account.status)));
                block.append(accountHead, accountRow('5 h', account.fiveHour), accountRow('Semanal', account.weekly));
                tooltip.append(block);
            }
        }
        const measured = measuredText(quota.measuredAt);
        if (measured)
            tooltip.append(make('div', 'agy-quota-footer', measured));
        else if (quota.kind !== 'external')
            tooltip.append(make('div', 'agy-quota-footer', 'Sin fecha de última actualización.'));
    }
    function positionTooltip() {
        if (!tooltip || !tooltipOwner)
            return;
        const rect = tooltipOwner.getBoundingClientRect();
        const width = tooltip.offsetWidth || 340;
        const height = tooltip.offsetHeight || 0;
        const margin = 8;
        let left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
        let top = rect.top - height - margin;
        if (top < margin)
            top = rect.bottom + margin;
        if (top + height > window.innerHeight - margin)
            top = Math.max(margin, window.innerHeight - height - margin);
        tooltip.style.left = `${Math.round(left)}px`;
        tooltip.style.top = `${Math.round(top)}px`;
    }
    function showQuotaTooltip(state, owner) {
        if (stopped)
            return;
        tooltipOwner = owner;
        const element = ensureTooltip();
        element.hidden = false;
        renderTooltip(state);
        positionTooltip();
    }
    function hideQuotaTooltip() {
        tooltipOwner = undefined;
        if (!tooltip)
            return;
        tooltip.hidden = true;
        tooltip.replaceChildren();
    }
    const visible = (element) => {
        for (let current = element; current; current = current.parentElement) {
            if (current.hidden || current.getAttribute('aria-hidden') === 'true')
                return false;
            const style = window.getComputedStyle(current);
            if (style.display === 'none' || style.visibility === 'hidden')
                return false;
        }
        return true;
    };
    const text = (element) => (element.textContent || '').replace(/[▾▲▼◂▸◀▶]/g, '').replace(/\s+/g, ' ').trim();
    const idFrom = (value) => typeof value === 'string' && uuid.test(value) ? value : undefined;
    const composers = () => {
        // Native 2.23 also puts .no-focus-agent-input on the model toolbar itself.
        // A composer must contain an editor; a styling class alone is not an editor.
        const editorSelector = 'textarea, [role="combobox"][contenteditable="true"]';
        const candidates = Array.from(document.querySelectorAll(composerSelector))
            .filter((candidate) => visible(candidate) && (candidate.matches(editorSelector) || candidate.querySelector(editorSelector)));
        return candidates
            .filter((candidate) => !candidates.some((other) => other !== candidate && candidate.contains(other)))
            .sort((a, b) => Number(b.matches(editorSelector)) - Number(a.matches(editorSelector)));
    };
    function conversationIdentity(element) {
        for (const attr of ['data-conversation-id', 'data-cascade-id']) {
            const id = idFrom(element.getAttribute(attr));
            if (id)
                return id;
        }
        // Only named conversation properties are identities. Never accept arbitrary React UUIDs,
        // message IDs, tool IDs, storage entries, or the most recently modified conversation.
        try {
            const key = Object.keys(element).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
            let fiber = key ? element[key] : undefined;
            for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
                const props = fiber.memoizedProps;
                if (!props || typeof props !== 'object')
                    continue;
                for (const value of [
                    props.conversationId, props.cascadeId, props.activeConversationId, props.currentConversationId,
                    props.conversation?.id, props.cascade?.id,
                ]) {
                    const id = idFrom(value);
                    if (id)
                        return id;
                }
            }
        }
        catch {
            /* Unknown React layout: leave identity unavailable. */
        }
        return undefined;
    }
    function readTarget(composer) {
        if (!composer.isConnected || !visible(composer))
            return undefined;
        let scope = composer;
        let trigger = scope.querySelector(triggerSelector);
        // Standalone 2.23 uses a Lexical contenteditable. Its model toolbar is a sibling,
        // so stop at the closest container with one model control instead of searching the page.
        if (composer.matches('[data-lexical-editor], [contenteditable="true"]')) {
            for (let depth = 0; !trigger && depth < 6 && scope.parentElement && scope.parentElement !== document.body; depth++) {
                scope = scope.parentElement;
                const controls = Array.from(scope.querySelectorAll(triggerSelector)).filter(visible);
                if (controls.length > 1)
                    break;
                if (controls.length === 1)
                    trigger = controls[0];
            }
        }
        if (!trigger) {
            trigger = Array.from(scope.querySelectorAll('button, [role="button"]')).find((button) => {
                if (button.hasAttribute('data-agy-context-ring') || !visible(button))
                    return false;
                const name = text(button);
                if (!name || name.length > 120 || /attach|add context|mention|send|submit/i.test(button.getAttribute('aria-label') || ''))
                    return false;
                return customNames.includes(name.toLowerCase()) ||
                    (/\b(gemini|claude|sonnet|opus|haiku|gpt|deepseek|qwen|llama|mistral)\b/i.test(name) &&
                        !!button.querySelector('svg, .codicon-chevron-down'));
            });
        }
        if (!trigger || !visible(trigger))
            return undefined;
        const modelName = text(trigger);
        if (!modelName)
            return undefined;
        let conversationId = conversationIdentity(composer) || conversationIdentity(trigger);
        const panel = composer.closest('[data-testid="conversation-view"], [data-testid="cascade-view"], [data-conversation-id], [data-cascade-id]');
        if (!conversationId && panel)
            conversationId = conversationIdentity(panel);
        // A route identifies only the sole composer; multi-pane/subagent views need their own IDs.
        if (!conversationId && composers().length === 1) {
            const route = `${window.location.pathname} ${window.location.hash}`;
            conversationId = idFrom(route.match(/(?:\/c\/|\/conversation\/)([a-f0-9-]{36})(?:[/?#\s]|$)/i)?.[1]);
        }
        return { trigger, modelName, conversationId, key: `${conversationId || ''}\n${modelName}` };
    }
    function render(state) {
        const { usage, target, ring } = state;
        const measured = usage?.source === 'measured' && typeof usage.currentTokens === 'number' && Number.isFinite(usage.currentTokens);
        const estimated = usage?.source === 'estimated' && typeof usage.currentTokens === 'number' && Number.isFinite(usage.currentTokens);
        const counted = measured || estimated;
        const count = counted ? usage.currentTokens : undefined;
        const limit = count === undefined ? undefined : usage?.maxTokens && usage.maxTokens > 0 ? usage.maxTokens : 1000000;
        const fraction = count !== undefined && limit ? Math.max(0, Math.min(1, count / limit)) : undefined;
        let description = measured
            ? `Contexto medido: ${count.toLocaleString('en-US')} tokens usados`
            : estimated
                ? `Estimación del transcript visible: ~${count.toLocaleString('en-US')} tokens`
                : 'Uso de contexto no disponible';
        if (fraction !== undefined)
            description += ` (${Math.round(fraction * 100)} %)`;
        if (limit)
            description += ` de ${limit.toLocaleString('en-US')} de límite de contexto (${usage?.limitSource === 'configured'
                ? 'configurado'
                : usage?.limitSource === 'public-catalog'
                    ? 'catálogo público'
                    : 'referencia'})`;
        description += measured
            ? '.'
            : '. No incluye prompts ocultos, definiciones de herramientas ni imágenes; el uso real puede ser mayor.';
        if (!target.conversationId)
            description += ' No se pudo identificar la conversación abierta.';
        if (!usage?.maxTokens && counted)
            description += ' Haz clic para buscar el límite exacto del modelo en el catálogo público.';
        // A single custom tooltip replaces the native title so all three spheres
        // always open the same card.
        if (ring.title)
            ring.removeAttribute('title');
        if (ring.getAttribute('aria-label') !== description)
            ring.setAttribute('aria-label', description);
        const glyph = fraction === undefined ? '—' : String(Math.round(fraction * 100));
        const svg = ringSvg(glyph, fraction);
        if (ring.innerHTML !== svg)
            ring.innerHTML = svg;
        const parent = target.trigger.parentElement;
        if (parent) {
            if (!parent.hasAttribute('data-agy-context-toolbar'))
                parent.setAttribute('data-agy-context-toolbar', '');
            toolbarParents.add(parent);
        }
        if (target.trigger.nextElementSibling !== ring)
            target.trigger.insertAdjacentElement('afterend', ring);
        renderQuota(state);
    }
    async function request(state, force = false) {
        if (stopped || states.get(state.composer) !== state)
            return;
        if (state.inFlight) {
            if (force)
                state.queued = true;
            return;
        }
        if (!force && Date.now() - state.lastRequest < 3000)
            return;
        const requested = state.target;
        const discoverLimit = state.discover;
        state.discover = false;
        state.inFlight = true;
        state.lastRequest = Date.now();
        try {
            const usage = await electron_1.ipcRenderer.invoke('storage:get-chat-context-usage', {
                conversationId: requested.conversationId,
                modelName: requested.modelName,
                discoverLimit,
            });
            const current = readTarget(state.composer);
            if (stopped || !current || states.get(state.composer) !== state)
                return;
            if (current.key !== requested.key) {
                state.target = current;
                state.usage = undefined;
                state.quota = undefined;
                state.quotaKey = undefined;
                state.quotaAt = 0;
                state.lastRequest = 0;
                state.queued = true;
                render(state);
                void loadQuota(state, true);
                return;
            }
            if (usage.conversationId && usage.conversationId !== requested.conversationId)
                return;
            state.target = current;
            if (typeof usage.maxTokens === 'number' && Number.isSafeInteger(usage.maxTokens) && usage.maxTokens > 0) {
                if (usage.limitSource === 'public-catalog')
                    limits.set(requested.modelName, { maxTokens: usage.maxTokens, limitSource: usage.limitSource, expires: Date.now() + 300000 });
            }
            else {
                const cached = limits.get(requested.modelName);
                if (cached && Date.now() < cached.expires)
                    Object.assign(usage, { maxTokens: cached.maxTokens, limitSource: cached.limitSource });
            }
            state.usage = usage;
            render(state);
        }
        catch {
            const current = readTarget(state.composer);
            if (states.get(state.composer) === state && current && current.key === requested.key) {
                state.usage = undefined;
                render(state);
            }
        }
        finally {
            state.inFlight = false;
            if (state.queued && !stopped && states.get(state.composer) === state) {
                state.queued = false;
                void request(state, true);
            }
        }
    }
    function refresh(force = false) {
        if (stopped)
            return;
        if (!namesPending && Date.now() - namesAt > 30000) {
            namesAt = Date.now();
            namesPending = true;
            void electron_1.ipcRenderer.invoke('storage:get-custom-models').then((models) => {
                customNames = Array.isArray(models) ? models.flatMap((model) => [model.displayName, model.name])
                    .filter((name) => typeof name === 'string').map((name) => name.toLowerCase()) : [];
                schedule();
            }).catch(() => { }).finally(() => { namesPending = false; });
        }
        // One trigger owns one ring, even if future native DOM changes provide
        // several plausible composer containers for the same model control.
        const targets = new Map();
        const triggers = new Set();
        for (const composer of composers()) {
            const target = readTarget(composer);
            if (target && !triggers.has(target.trigger)) {
                targets.set(composer, target);
                triggers.add(target.trigger);
            }
        }
        for (const [composer, state] of states) {
            if (!targets.has(composer)) {
                if (tooltipOwner === state.ring || tooltipOwner === state.five || tooltipOwner === state.weekly)
                    hideQuotaTooltip();
                state.ring.remove();
                state.five.remove();
                state.weekly.remove();
                states.delete(composer);
            }
        }
        for (const [composer, target] of targets) {
            let state = states.get(composer);
            let changed = false;
            if (!state) {
                const ring = document.createElement('button');
                ring.type = 'button';
                ring.dataset.agyContextRing = '';
                ring.className = 'agy-context-usage';
                ring.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;padding:0;border:0;background:transparent;color:rgba(255,255,255,.85);cursor:help;';
                const five = document.createElement('button');
                five.type = 'button';
                five.dataset.agyQuotaRing = '';
                five.dataset.window = 'fiveHour';
                five.setAttribute('aria-label', 'Límite de 5 horas');
                const weekly = document.createElement('button');
                weekly.type = 'button';
                weekly.dataset.agyQuotaRing = '';
                weekly.dataset.window = 'weekly';
                weekly.setAttribute('aria-label', 'Límite semanal');
                state = { composer, target, ring, five, weekly, inFlight: false, queued: false, discover: false, lastRequest: 0 };
                const ownState = state;
                ring.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    ownState.discover = !ownState.usage?.maxTokens;
                    void request(ownState, true);
                });
                ring.addEventListener('mousedown', (event) => event.stopPropagation());
                ring.addEventListener('mouseenter', () => showQuotaTooltip(ownState, ring));
                ring.addEventListener('mouseleave', hideQuotaTooltip);
                ring.addEventListener('focus', () => showQuotaTooltip(ownState, ring));
                ring.addEventListener('blur', hideQuotaTooltip);
                // Both quota spheres share one tooltip; clicking toggles it so touch
                // devices and keyboard users can read it without hovering.
                for (const sphere of [five, weekly]) {
                    sphere.addEventListener('click', (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (tooltipOwner === sphere)
                            hideQuotaTooltip();
                        else
                            showQuotaTooltip(ownState, sphere);
                    });
                    sphere.addEventListener('mousedown', (event) => event.stopPropagation());
                    sphere.addEventListener('mouseenter', () => showQuotaTooltip(ownState, sphere));
                    sphere.addEventListener('mouseleave', hideQuotaTooltip);
                    sphere.addEventListener('focus', () => showQuotaTooltip(ownState, sphere));
                    sphere.addEventListener('blur', hideQuotaTooltip);
                }
                states.set(composer, state);
                changed = true;
            }
            else if (state.target.key !== target.key) {
                state.usage = undefined;
                state.quota = undefined;
                state.quotaKey = undefined;
                state.quotaAt = 0;
                state.lastRequest = 0;
                changed = true;
            }
            state.target = target;
            render(state);
            void request(state, force || changed);
            void loadQuota(state, changed);
        }
    }
    function schedule() {
        if (stopped || debounce)
            return;
        debounce = setTimeout(() => { debounce = undefined; refresh(); }, 100);
    }
    const observer = new MutationObserver((records) => {
        if (records.some((record) => !(record.target instanceof Element &&
            record.target.closest('[data-agy-context-ring], [data-agy-quota-ring], [data-agy-quota-tooltip]'))))
            schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'data-conversation-id', 'data-cascade-id'] });
    const focus = () => refresh(true);
    const route = () => refresh(true);
    const reposition = () => {
        if (tooltipOwner)
            positionTooltip();
    };
    const escape = (event) => {
        if (event.key === 'Escape')
            hideQuotaTooltip();
    };
    window.addEventListener('focus', focus);
    window.addEventListener('popstate', route);
    window.addEventListener('hashchange', route);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('keydown', escape);
    // Polling also catches transcript appends with no renderer DOM change and missed SPA route events.
    const poll = setInterval(() => refresh(), 5000);
    // Countdowns and "measured N min ago" labels stay honest without new IPC reads.
    const quotaTick = setInterval(() => {
        for (const state of states.values())
            renderQuota(state);
    }, 30000);
    window.addEventListener('pagehide', () => {
        stopped = true;
        observer.disconnect();
        if (debounce)
            clearTimeout(debounce);
        clearInterval(poll);
        clearInterval(quotaTick);
        window.removeEventListener('focus', focus);
        window.removeEventListener('popstate', route);
        window.removeEventListener('hashchange', route);
        window.removeEventListener('scroll', reposition, true);
        window.removeEventListener('resize', reposition);
        window.removeEventListener('keydown', escape);
        hideQuotaTooltip();
        tooltip?.remove();
        tooltip = undefined;
        for (const state of states.values()) {
            state.ring.remove();
            state.five.remove();
            state.weekly.remove();
        }
        states.clear();
        quotaCache.clear();
        quotaPending.clear();
        for (const parent of toolbarParents)
            parent.removeAttribute('data-agy-context-toolbar');
        toolbarParents.clear();
        style.remove();
    }, { once: true });
    refresh();
});
//# sourceMappingURL=contextUsagePreload.js.map