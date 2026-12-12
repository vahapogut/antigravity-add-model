"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Custom-model UI, appended to the vendor preload. Sandboxed preloads require Electron only. */
const electron_1 = require("electron");
const storageAPI = {
    getCustomModels: () => electron_1.ipcRenderer.invoke('storage:get-custom-models'),
    saveCustomModel: (model) => electron_1.ipcRenderer.invoke('storage:save-custom-model', model),
    deleteCustomModel: (name) => electron_1.ipcRenderer.invoke('storage:delete-custom-model', name),
    testModelConnection: (model) => electron_1.ipcRenderer.invoke('storage:test-model-connection', model),
    testModelGeneration: (model) => electron_1.ipcRenderer.invoke('storage:test-model-generation', model),
    getPresets: () => electron_1.ipcRenderer.invoke('storage:get-provider-presets'),
    discoverModels: (params) => electron_1.ipcRenderer.invoke('storage:discover-models', params),
};
window.addEventListener('DOMContentLoaded', () => {
    let modelList = [];
    let renderVersion = 0;
    let searchTerm = '';
    let cancelModalOperation;
    const requireSuccess = (result) => {
        if (!result?.success)
            throw new Error(result?.error || 'The operation could not be completed.');
        return result;
    };
    function element(tag, className = '', text = '') {
        const node = document.createElement(tag);
        node.className = className;
        if (text)
            node.textContent = text;
        return node;
    }
    function setStatus(target, text, error = false) {
        target.textContent = text;
        target.className = `agy-status${error ? ' agy-error' : ''}`;
    }
    function statusNode() {
        const node = element('div', 'agy-status');
        node.setAttribute('role', 'status');
        node.setAttribute('aria-live', 'polite');
        return node;
    }
    function button(label, action, status, primary = false) {
        const node = element('button', `agy-btn${primary ? ' agy-primary' : ''}`, label);
        node.type = 'button';
        node.addEventListener('click', async () => {
            // Fleet saves read and replace complete model records. Other settings
            // actions must not submit an older record while that transaction is pending.
            if (node.disabled || fleetBusy)
                return;
            node.disabled = true;
            try {
                await action();
            }
            catch (error) {
                const target = status || document.getElementById('agy-main-status');
                if (target)
                    setStatus(target, error instanceof Error ? error.message : String(error), true);
            }
            finally {
                node.disabled = false;
            }
        });
        return node;
    }
    function field(parent, title, id, value = '', type = 'text') {
        const label = element('label', 'agy-field');
        label.htmlFor = id;
        label.append(element('span', '', title));
        const input = element('input');
        input.id = id;
        input.type = type;
        input.value = value;
        input.autocomplete = 'off';
        label.append(input);
        parent.append(label);
        return input;
    }
    function selectField(parent, title, id, options, value) {
        const label = element('label', 'agy-field');
        label.htmlFor = id;
        label.append(element('span', '', title));
        const select = element('select');
        select.id = id;
        for (const [key, caption] of options) {
            const option = element('option', '', caption);
            option.value = key;
            select.append(option);
        }
        select.value = value;
        label.append(select);
        parent.append(label);
        return select;
    }
    function jsonField(parent, title, id, value) {
        const label = element('label', 'agy-field');
        label.htmlFor = id;
        label.append(element('span', '', title));
        const input = element('textarea');
        input.id = id;
        input.rows = 3;
        input.spellcheck = false;
        input.value = value ? JSON.stringify(value, null, 2) : '';
        input.placeholder = '{}';
        label.append(input);
        parent.append(label);
        return input;
    }
    function textAreaField(parent, title, id, value, placeholder) {
        const label = element('label', 'agy-field');
        label.htmlFor = id;
        label.append(element('span', '', title));
        const input = element('textarea');
        input.id = id;
        input.rows = 3;
        input.value = typeof value === 'string' ? value : '';
        input.placeholder = placeholder;
        label.append(input);
        parent.append(label);
        return input;
    }
    function readJson(input, title) {
        if (!input.value.trim())
            return undefined;
        try {
            const value = JSON.parse(input.value);
            if (!value || Array.isArray(value) || typeof value !== 'object')
                throw new Error();
            return value;
        }
        catch {
            throw new Error(`${title} must be a JSON object.`);
        }
    }
    function readNumber(input, title, minimum = 0) {
        if (!input.value.trim())
            return undefined;
        const value = Number(input.value);
        if (!Number.isSafeInteger(value) || value < minimum)
            throw new Error(`${title} must be a whole number of at least ${minimum}.`);
        return value;
    }
    function validUrl(value) {
        let url;
        try {
            url = new URL(value.trim());
        }
        catch {
            throw new Error('Enter a complete http:// or https:// API URL.');
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            throw new Error('Use an HTTP or HTTPS URL. Enter credentials in the API key field.');
        return value.trim();
    }
    function isSpanishUi() {
        if (typeof document !== 'undefined') {
            if (document.querySelector('[role="dialog"][aria-label="Configuración"]'))
                return true;
            const bodyText = document.body?.textContent || '';
            if (/\b(?:Configuración|Límite semanal restante|Ver uso|Habilitar|Modelos Gemini)\b/.test(bodyText))
                return true;
        }
        try {
            return /^es\b/i.test(window.navigator?.language || '');
        }
        catch {
            return false;
        }
    }
    function tr(es, en) {
        return isSpanishUi() ? es : en;
    }
    function createInfoIcon(tooltip) {
        const btn = document.createElement('span');
        btn.className = 'agy-info-icon';
        btn.title = tooltip;
        btn.setAttribute('aria-label', tooltip);
        btn.setAttribute('role', 'img');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.4');
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', '8');
        circle.setAttribute('cy', '8');
        circle.setAttribute('r', '6.2');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', '8');
        line.setAttribute('y1', '7.2');
        line.setAttribute('x2', '8');
        line.setAttribute('y2', '11');
        line.setAttribute('stroke-linecap', 'round');
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('cx', '8');
        dot.setAttribute('cy', '4.9');
        dot.setAttribute('r', '0.6');
        dot.setAttribute('fill', 'currentColor');
        svg.append(circle, line, dot);
        btn.append(svg);
        return btn;
    }
    function installStyles() {
        if (document.getElementById('agy-manager-style'))
            return;
        const style = element('style');
        style.id = 'agy-manager-style';
        style.textContent = `
      #agy-custom-models-section,#agy-modal-overlay{font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#e4e4e7;box-sizing:border-box}
      #agy-custom-models-section *,#agy-modal-overlay *{box-sizing:border-box}
      #agy-custom-models-section [hidden],#agy-modal-overlay [hidden]{display:none!important}
      #agy-custom-models-section{margin:24px 0 12px;padding:0;border:none;background:transparent;min-width:0}
      #agy-custom-models-section h2{font-size:13px;margin:0;color:#f4f4f5;font-weight:600;display:inline-flex;align-items:center;gap:6px}
      #agy-modal-overlay h2{font-size:15px;margin:0;color:#fafafa;font-weight:600}
      #agy-custom-models-section h3{font-size:12px;margin:0;color:#f4f4f5;font-weight:600;display:inline-flex;align-items:center;gap:6px}
      .agy-info-icon{display:inline-flex;align-items:center;justify-content:center;color:#71717a;cursor:help;vertical-align:middle;transition:color .15s ease}
      .agy-info-icon:hover{color:#e4e4e7}
      .agy-toolbar,.agy-actions,.agy-group-heading,.agy-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      .agy-toolbar{justify-content:space-between;margin-bottom:8px}.agy-actions{margin:6px 0}
      .agy-muted{color:#a1a1aa;font-size:11.5px;overflow-wrap:anywhere}.agy-group{margin-top:14px}
      .agy-group-heading{justify-content:space-between;margin-bottom:6px;padding:0 2px}
      .agy-group-card{border:1px solid rgba(255,255,255,.08);border-radius:10px;background:rgba(255,255,255,.012);overflow:hidden}
      .agy-row{justify-content:space-between;align-items:flex-start;flex-wrap:nowrap;gap:14px;padding:12px 16px;border-top:1px solid rgba(255,255,255,.06);background:transparent;transition:background .12s ease}
      .agy-row:first-child{border-top:none}
      .agy-row:hover{background:rgba(255,255,255,.025)}
      .agy-row-info{flex:1;min-width:0;overflow-wrap:anywhere}.agy-row[data-enabled="false"] .agy-row-info{opacity:.52}
      .agy-row-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px;line-height:1.35}
      .agy-row-head strong{font-size:13.5px;font-weight:600;color:#fafafa;display:inline-flex;align-items:center;gap:6px}
      .agy-row-model-id{color:#a1a1aa;font-size:12px;font-weight:400}
      .agy-row-usage{display:inline-flex;align-items:center;gap:8px;flex:none;padding-top:2px;cursor:help}
      .agy-row-usage-pct{font-size:13px;font-weight:600;color:#fafafa;font-variant-numeric:tabular-nums;white-space:nowrap}
      .agy-row-usage-pct[data-muted="true"]{color:#a1a1aa;font-weight:500;font-size:12px}
      .agy-row-usage-ring{width:26px;height:26px;flex:none;display:block}
      .agy-row .agy-actions{margin:8px 0 0;gap:6px}
      .agy-row .agy-btn{font-weight:600;padding:0 11px}
      #agy-custom-models-section .agy-btn,#agy-modal-overlay .agy-btn{appearance:none;font:inherit;font-size:11px;font-weight:500;line-height:1;height:26px;padding:0 10px;color:#e4e4e7;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.12);border-radius:9999px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;transition:background .15s ease,border-color .15s ease}
      #agy-custom-models-section .agy-primary,#agy-modal-overlay .agy-primary{height:28px;padding:0 14px;font-size:12px;background:#2563eb;color:#ffffff;border-color:#2563eb;font-weight:600}
      #agy-custom-models-section .agy-btn:hover,#agy-modal-overlay .agy-btn:hover{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.22)}
      #agy-custom-models-section .agy-primary:hover,#agy-modal-overlay .agy-primary:hover{background:#1d4ed8;border-color:#1d4ed8}
      #agy-custom-models-section .agy-btn:disabled,#agy-modal-overlay .agy-btn:disabled{opacity:.45;cursor:wait}
      #agy-custom-models-section :focus-visible,#agy-modal-overlay :focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
      .agy-status{color:#86efac;font-size:11.5px;margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}.agy-status:empty{display:none}.agy-error{color:#fca5a5}
      .agy-field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;min-width:0;color:#a1a1aa;font-size:11.5px}
      #agy-custom-models-section #agy-model-search{height:30px;padding:0 10px;border-radius:8px;background:rgba(255,255,255,.025);border:1px solid rgba(255,255,255,.1);color:#e4e4e7;font-size:12px}
      .agy-picker-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-right:8px;flex:none;vertical-align:middle}
      .agy-picker-icon svg,.agy-picker-icon img{width:16px;height:16px;display:block}
      .agy-other-usage-popover{position:fixed;z-index:2147483001;width:300px;max-width:calc(100vw - 24px);max-height:min(420px,calc(100vh - 32px));overflow-y:auto;padding:12px 14px;border:1px solid rgba(255,255,255,.1);border-radius:12px;background:rgba(20,20,23,.98);box-shadow:0 12px 36px rgba(0,0,0,.6);color:#e4e4e7;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:left}
      .agy-other-usage-popover[hidden]{display:none}
      .agy-oup-header{font-size:11px;color:#a1a1aa;margin:0 0 10px}
      .agy-oup-group{margin-bottom:12px}.agy-oup-group:last-child{margin-bottom:0}
      .agy-oup-title{font-size:13px;font-weight:600;color:#fafafa;margin:0 0 6px;display:flex;align-items:center;gap:6px}
      .agy-oup-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0}
      .agy-oup-left{min-width:0;flex:1}
      .agy-oup-label{font-size:12px;color:#a1a1aa;line-height:1.35}
      .agy-oup-sub{font-size:11px;color:#71717a;line-height:1.3}
      .agy-oup-right{display:inline-flex;align-items:center;gap:8px;flex:none;font-size:12px;color:#e4e4e7;font-variant-numeric:tabular-nums;white-space:nowrap}
      .agy-oup-ring{width:18px;height:18px;flex:none;display:block}
      #agy-custom-models-section input,#agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea{font:inherit;width:100%;background:#25252a;border:1px solid #414149;border-radius:6px;color:#fafafa;padding:8px 10px;min-width:0}
      #agy-modal-overlay textarea{font-family:ui-monospace,monospace;resize:vertical}#agy-modal-overlay input[type=checkbox]{width:auto;accent-color:#a78bfa}
      #agy-modal-overlay{position:fixed;inset:0;z-index:999999;background:#000a;display:flex;align-items:center;justify-content:center;padding:20px}
      #agy-modal-card{width:680px;max-width:100%;max-height:90vh;overflow:auto;background:#18181b;border:1px solid #414149;border-radius:12px;padding:24px;box-shadow:0 24px 80px #0008}
      .agy-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.agy-discovery{max-height:240px;overflow:auto;margin:12px 0}
      .agy-choice{display:flex;gap:10px;align-items:center;padding:7px 0;overflow-wrap:anywhere}.agy-choice span{min-width:0}
      #agy-modal-overlay details{border:1px solid #303036;border-radius:8px;margin:12px 0;padding:12px}#agy-modal-overlay summary{cursor:pointer;margin-bottom:10px;font-weight:500}
      .agy-fleet{margin:18px 0;border:1px solid #303036;border-radius:10px;padding:14px;min-width:0}.agy-fleet-table{width:100%;border-collapse:separate;border-spacing:0 12px;text-align:left;table-layout:fixed}.agy-fleet-table td{padding:0}.agy-fleet-card{background:#202024;border:1px solid #3f3f46;border-radius:10px;padding:16px;min-width:0}.agy-fleet-card-header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.agy-fleet-card-header .agy-actions{margin:0}.agy-fleet-label{font-size:14px;font-weight:600;overflow-wrap:anywhere}.agy-fleet-pools{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:12px;margin-top:14px}.agy-fleet-pool{border:1px solid #303036;border-radius:8px;padding:12px;background:#18181b;min-width:0}.agy-fleet-pool .agy-actions{margin-bottom:0}.agy-fleet-account-state{margin-top:5px}.agy-pool-badge{display:inline-block;padding:2px 6px;border-radius:5px;background:#27272c;color:#a1a1aa;font-size:11px}.agy-pool-preferred,.agy-plan-pro{color:#86efac}.agy-pool-disabled{color:#fca5a5}.agy-fleet-quotas{display:grid;gap:10px;margin:12px 0}.agy-quota-group{display:grid;gap:8px}.agy-quota-group-title{font-size:11px;font-weight:600;color:#d4d4d8}.agy-quota-bucket{min-width:0}.agy-quota-heading{display:flex;justify-content:space-between;gap:8px;font-size:12px;flex-wrap:wrap}.agy-quota-bucket progress{display:block;width:100%;height:7px;margin:5px 0;accent-color:#86efac}.agy-quota-bucket[data-exhausted="true"] progress{accent-color:#f87171}.agy-quota-bucket[data-exhausted="true"] .agy-quota-value{color:#fca5a5}.agy-quota-reset{font-size:11px;color:#a1a1aa}.agy-fleet-fallback{display:flex;align-items:center;gap:8px;font-size:12px}.agy-fleet-fallback input{width:auto!important;accent-color:#86efac}.agy-fleet-details[hidden]{display:none}
      #agy-fleet-target-pool{font:inherit;color:#fafafa;background:#25252a;border:1px solid #414149;border-radius:6px;padding:6px;max-width:240px}#agy-fleet-target-pool option{background:#25252a;color:#fafafa}
      .agy-model-search-box{padding:3px 8px;margin:1px 0}.agy-model-search-row{display:flex;gap:6px;align-items:center;height:28px}.agy-model-search-input{box-sizing:border-box;flex:1;min-width:0;height:28px;font:inherit;font-size:12px;line-height:26px;color:inherit;background:transparent;border:1px solid #52525b;border-radius:5px;padding:0 8px}.agy-model-test-button{box-sizing:border-box;height:28px;font:inherit;font-size:11px;line-height:26px;color:#e4e4e7;background:#27272c;border:1px solid #414149;border-radius:5px;padding:0 8px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center}.agy-model-test-button:disabled{opacity:.55;cursor:wait}.agy-model-no-results{padding:6px 8px;color:#a1a1aa;font-size:12px}.agy-hide-native-badge{display:none!important}
      .agy-limit-meta{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;align-items:center}.agy-limit-chip{display:inline-flex;align-items:center;padding:1px 6px;border-radius:9999px;background:#27272c;border:1px solid #3f3f46;color:#a1a1aa;font-size:10px;line-height:1.4;white-space:nowrap}.agy-picker-meta{display:inline-block;margin-left:6px;color:#a1a1aa;font-size:10px;line-height:1.2;vertical-align:middle;white-space:nowrap;opacity:.85}
      .agy-generation-dot{display:inline-block;margin-left:5px;color:#22c55e;font-size:20px;font-weight:700;line-height:1;vertical-align:middle;transform:translateY(-1px)}.agy-generation-dot[hidden]{display:none!important}
      @media(max-width:600px){.agy-grid{grid-template-columns:1fr}#agy-modal-card{padding:16px}.agy-row .agy-actions{width:100%}}
    `;
        document.head.append(style);
    }
    function openModal(title) {
        cancelModalOperation?.();
        cancelModalOperation = undefined;
        document.getElementById('agy-modal-overlay')?.remove();
        const previousFocus = document.activeElement;
        const overlay = element('div');
        overlay.id = 'agy-modal-overlay';
        const card = element('div');
        card.id = 'agy-modal-card';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-labelledby', 'agy-modal-title');
        const header = element('div', 'agy-toolbar');
        const heading = element('h2', '', title);
        heading.id = 'agy-modal-title';
        const close = () => {
            if (!overlay.isConnected)
                return;
            cancelModalOperation?.();
            cancelModalOperation = undefined;
            overlay.remove();
            if (previousFocus?.isConnected)
                previousFocus.focus({ preventScroll: true });
        };
        header.append(heading, button('Close', close));
        const body = element('div');
        const status = statusNode();
        card.append(header, body, status);
        overlay.append(card);
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay)
                close();
        });
        overlay.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
            if (event.key !== 'Tab')
                return;
            const controls = Array.from(card.querySelectorAll('button:not(:disabled),input:not(:disabled),select,textarea,summary'));
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
            }
            else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
            }
        });
        document.body.append(overlay);
        header.querySelector('button')?.focus();
        return { body, status, close };
    }
    function createGoogleAccountPanel(parent, initialAccounts, modelName) {
        let accounts = initialAccounts.map((account) => ({ ...account }));
        const locallyEdited = new Set();
        let accountOperationAttempt = 0;
        let accountOperationPending = false;
        const panel = element('details');
        panel.open = true;
        panel.append(element('summary', '', 'Google accounts'));
        panel.append(element('p', 'agy-muted', 'Add up to 50 accounts you own using Antigravity sign-in, your Desktop OAuth client, or a credential file. Save the model to retain changes. Existing secrets stay masked. Prepare account checks the Cloud Code project and may activate the available free tier.'));
        const list = element('div');
        list.id = 'agy-google-accounts-list';
        const editor = element('div');
        const status = statusNode();
        const randomId = () => `account-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const addAccount = (account) => {
            if (!account.id || (!account.refreshToken && !account.accessToken))
                throw new Error('An account needs an ID and a refresh token or access token.');
            if (account.refreshToken && !account.clientId)
                throw new Error('An OAuth client ID is required with a refresh token.');
            const index = accounts.findIndex((value) => value.id === account.id);
            if (index < 0) {
                if (accounts.length >= 50)
                    throw new Error('A model can contain at most 50 Google accounts.');
                accounts.push(account);
            }
            else
                accounts[index] = account;
            locallyEdited.add(account.id);
            renderAccounts();
        };
        function editAccount(account) {
            editor.replaceChildren();
            editor.append(element('h3', '', account ? 'Edit account' : 'Add account credentials'));
            const accountGrid = element('div', 'agy-grid');
            const id = field(accountGrid, 'Account ID', 'agy-account-id', account?.id || randomId());
            const label = field(accountGrid, 'Label', 'agy-account-label', account?.label || '');
            const clientId = field(accountGrid, 'Desktop OAuth client ID', 'agy-account-client-id', account?.clientId || '');
            const clientSecret = field(accountGrid, 'OAuth client secret (if required)', 'agy-account-client-secret', account?.clientSecret || '', 'password');
            const refresh = field(accountGrid, 'Refresh token', 'agy-account-refresh-token', account?.refreshToken || '', 'password');
            const access = field(accountGrid, 'Access token (optional with refresh token)', 'agy-account-access-token', account?.accessToken || '', 'password');
            const expires = field(accountGrid, 'Access token expiry (Unix milliseconds)', 'agy-account-expires-at', account?.expiresAt != null ? String(account.expiresAt) : '', 'number');
            const project = field(accountGrid, 'Cloud project (optional)', 'agy-account-project', account?.project || '');
            editor.append(accountGrid);
            const actions = element('div', 'agy-actions');
            actions.append(button('Apply account', () => {
                const accountId = id.value.trim();
                if (account && accountId !== account.id && accounts.some((value) => value.id === accountId))
                    throw new Error('That account ID already exists.');
                const updated = {
                    id: accountId,
                    label: label.value.trim(),
                    clientId: clientId.value.trim(),
                    clientSecret: clientSecret.value.trim(),
                    refreshToken: refresh.value.trim(),
                    accessToken: access.value.trim(),
                    expiresAt: readNumber(expires, 'Token expiry', 1),
                    project: project.value.trim(),
                    authMode: account?.authMode,
                    cloudCodeEndpoint: account?.cloudCodeEndpoint,
                    enabled: account?.enabled !== false,
                };
                // IDs bind masked secrets to their stored record, so changing an existing ID requires fresh credentials.
                if (account &&
                    accountId !== account.id &&
                    [updated.refreshToken, updated.accessToken, updated.clientSecret].some((value) => value?.includes('***')))
                    throw new Error('Keep the account ID unchanged when using masked credentials.');
                addAccount(updated);
                if (account && accountId !== account.id)
                    accounts = accounts.filter((value) => value.id !== account.id);
                editor.replaceChildren();
                renderAccounts();
                setStatus(status, 'Account updated. Save the model to keep these changes.');
            }, status), button('Cancel account edit', () => editor.replaceChildren(), status));
            editor.append(actions);
        }
        function renderAccounts() {
            list.replaceChildren();
            if (!accounts.length)
                list.append(element('p', 'agy-muted', 'No Google accounts configured.'));
            for (const account of accounts) {
                const row = element('div', 'agy-row');
                const info = element('div', 'agy-row-info');
                info.append(element('strong', '', account.label || account.id), element('div', 'agy-muted', `${account.id} · ${account.enabled === false ? 'Disabled' : 'Enabled'}${account.project ? ` · ${account.project}` : ''}`));
                const actions = element('div', 'agy-actions');
                actions.append(button('Edit account', () => editAccount(account), status), button(account.enabled === false ? 'Enable account' : 'Disable account', () => {
                    account.enabled = account.enabled === false;
                    renderAccounts();
                }, status), button('Test account', async () => {
                    setStatus(status, 'Checking account access and quota…');
                    const result = await electron_1.ipcRenderer.invoke('storage:google-test-account', modelName && !locallyEdited.has(account.id)
                        ? { modelName, accountId: account.id }
                        : { account, ...(modelName ? { modelName } : {}) });
                    requireSuccess(result);
                    setStatus(status, result.message ||
                        (result.quota
                            ? `Account verified. Quota: ${JSON.stringify(result.quota)}`
                            : 'Account verified. Generation was not tested.'));
                }, status), button('Prepare account', async () => {
                    if (accountOperationPending)
                        throw new Error('Wait for the current Google account operation or cancel it.');
                    accountOperationPending = true;
                    const attempt = ++accountOperationAttempt;
                    const cancel = () => {
                        accountOperationAttempt++;
                        void electron_1.ipcRenderer.invoke('storage:google-login-cancel').catch(() => { });
                    };
                    cancelModalOperation = cancel;
                    try {
                        setStatus(status, 'Preparing account access and Cloud Code project…');
                        const result = await electron_1.ipcRenderer.invoke('storage:google-account-prepare', {
                            ...(modelName && !locallyEdited.has(account.id)
                                ? { modelName, accountId: account.id }
                                : { account, ...(modelName ? { modelName } : {}) }),
                            allowOnboard: true,
                        });
                        if (!panel.isConnected || accountOperationAttempt !== attempt)
                            return;
                        requireSuccess(result);
                        if (!accounts.some((value) => value.id === account.id))
                            return;
                        if (!result.account || result.account.id !== account.id)
                            throw new Error('Account preparation did not return the selected account.');
                        addAccount({ ...account, ...result.account });
                        setStatus(status, result.message ||
                            'Account prepared. Save the model to retain the project. Generation was not tested.');
                    }
                    finally {
                        accountOperationPending = false;
                        if (cancelModalOperation === cancel)
                            cancelModalOperation = undefined;
                    }
                }, status), button('Remove account', () => {
                    accounts = accounts.filter((value) => value.id !== account.id);
                    locallyEdited.delete(account.id);
                    renderAccounts();
                }, status));
                row.append(info, actions);
                list.append(row);
            }
        }
        const actions = element('div', 'agy-actions');
        actions.append(button('Add account', () => editAccount(), status), button('Pool status', async () => {
            const result = await electron_1.ipcRenderer.invoke('storage:google-pool-status');
            if (result?.success === false)
                requireSuccess(result);
            setStatus(status, JSON.stringify(result, null, 2));
        }, status));
        const login = element('details');
        login.append(element('summary', '', 'Sign in with Google'));
        const loginMode = selectField(login, 'Sign-in method', 'agy-google-login-auth-mode', [
            ['antigravity', 'Antigravity account'],
            ['custom', 'My Desktop OAuth client'],
        ], 'antigravity');
        const loginHelp = element('p', 'agy-muted');
        login.append(loginHelp);
        const loginLabel = field(login, 'Account label', 'agy-google-login-label');
        const loginClient = field(login, 'Desktop OAuth client ID', 'agy-google-login-client-id');
        const loginSecret = field(login, 'OAuth client secret (if required)', 'agy-google-login-client-secret', '', 'password');
        const updateLoginMode = () => {
            const native = loginMode.value === 'antigravity';
            loginClient.closest('label').hidden = native;
            loginSecret.closest('label').hidden = native;
            loginHelp.textContent = native
                ? 'Sign in through your browser using the installed Antigravity app’s OAuth client. This prepares your Cloud Code project and may activate the available free tier. A recognized Antigravity installation is required. Repeat for each account, then save the model. Generation must be tested separately.'
                : 'Enter a Desktop OAuth client from your Google Cloud project. Your project and account must have access to the configured Cloud Code service. Repeat Sign in with Google for each account, then save the model.';
        };
        loginMode.addEventListener('change', updateLoginMode);
        updateLoginMode();
        const loginActions = element('div', 'agy-actions');
        loginActions.append(button('Sign in with Google', async () => {
            const authMode = loginMode.value === 'custom' ? 'custom' : 'antigravity';
            if (authMode === 'custom' && !loginClient.value.trim())
                throw new Error('Enter your Desktop OAuth client ID.');
            if (accountOperationPending)
                throw new Error('Wait for the current Google account operation or cancel it.');
            accountOperationPending = true;
            const attempt = ++accountOperationAttempt;
            const cancel = () => {
                accountOperationAttempt++;
                void electron_1.ipcRenderer.invoke('storage:google-login-cancel').catch(() => { });
            };
            cancelModalOperation = cancel;
            for (const input of [loginMode, loginLabel, loginClient, loginSecret])
                input.disabled = true;
            setStatus(status, authMode === 'antigravity'
                ? 'Complete consent in your browser, then wait for account preparation. Browser login expires after two minutes.'
                : 'Complete consent in your browser. This login expires after two minutes.');
            try {
                const result = await electron_1.ipcRenderer.invoke('storage:google-login', {
                    authMode,
                    ...(authMode === 'custom'
                        ? { clientId: loginClient.value.trim(), clientSecret: loginSecret.value.trim() || undefined }
                        : {}),
                    label: loginLabel.value.trim() || undefined,
                });
                if (!panel.isConnected || accountOperationAttempt !== attempt)
                    return;
                requireSuccess(result);
                if (!result.account)
                    throw new Error('Google login did not return an account.');
                addAccount(result.account);
                loginSecret.value = '';
                setStatus(status, 'Account authorized. Save the model within 10 minutes to retain it; otherwise sign in again. Use Test account to check service access and quota, then Test generation to verify a model response.');
            }
            finally {
                accountOperationPending = false;
                for (const input of [loginMode, loginLabel, loginClient, loginSecret])
                    input.disabled = false;
                if (cancelModalOperation === cancel)
                    cancelModalOperation = undefined;
            }
        }, status), button('Cancel Google login', async () => {
            accountOperationAttempt++;
            requireSuccess(await electron_1.ipcRenderer.invoke('storage:google-login-cancel'));
            cancelModalOperation = undefined;
            setStatus(status, 'Google login cancelled.');
        }, status));
        login.append(loginActions);
        const importer = element('details');
        importer.append(element('summary', '', 'Import account credentials'));
        importer.append(element('p', 'agy-muted', 'Import your own authorized_user JSON, an account object, or an accounts array. Importing does not open a browser or make network requests.'));
        const accountJson = jsonField(importer, 'Account JSON', 'agy-google-account-json', undefined);
        const file = field(importer, 'Credential JSON file', 'agy-google-account-file', '', 'file');
        file.accept = '.json,application/json';
        file.addEventListener('change', async () => {
            try {
                const selected = file.files?.[0];
                if (!selected)
                    return;
                if (selected.size > 512 * 1024)
                    throw new Error('Account files must be smaller than 512 KB.');
                accountJson.value = await selected.text();
            }
            catch (error) {
                setStatus(status, String(error), true);
            }
        });
        importer.append(button('Import accounts', () => {
            let data;
            try {
                data = JSON.parse(accountJson.value);
            }
            catch {
                throw new Error('Account credentials must be valid JSON.');
            }
            const root = data;
            const values = Array.isArray(data) ? data : root?.accounts || root?.googleAccounts || [data];
            if (!Array.isArray(values) || !values.length || values.length + accounts.length > 50)
                throw new Error('Import between 1 and 50 accounts.');
            const incoming = values.map((value) => {
                if (!value || typeof value !== 'object' || Array.isArray(value))
                    throw new Error('Each account must be a JSON object.');
                const entry = value;
                const text = (key, alternate = key) => String(entry[key] || entry[alternate] || '');
                const account = {
                    id: text('id') || randomId(),
                    label: text('label', 'accountEmail') || 'Imported account',
                    refreshToken: text('refreshToken', 'refresh_token'),
                    accessToken: text('accessToken', 'access_token'),
                    clientId: text('clientId', 'client_id'),
                    clientSecret: text('clientSecret', 'client_secret'),
                    project: text('project', 'quota_project_id'),
                    ...(entry.authMode === 'custom' || entry.authMode === 'antigravity' ? { authMode: entry.authMode } : {}),
                    ...(entry.cloudCodeEndpoint ? { cloudCodeEndpoint: text('cloudCodeEndpoint') } : {}),
                    enabled: entry.enabled !== false,
                    ...(entry.expiresAt != null ? { expiresAt: Number(entry.expiresAt) } : {}),
                };
                if (!account.refreshToken && !account.accessToken)
                    throw new Error('An imported account must contain a refresh token or access token.');
                if (account.refreshToken && !account.clientId)
                    throw new Error('An imported refresh token requires its OAuth client ID.');
                return account;
            });
            for (const account of incoming)
                addAccount(account);
            accountJson.value = '';
            file.value = '';
            setStatus(status, `Imported ${incoming.length} accounts. Save the model to encrypt and retain them.`);
        }, status));
        panel.append(list, actions, editor, login, importer, status);
        parent.append(panel);
        renderAccounts();
        return () => accounts.map((account) => ({ ...account }));
    }
    const nonSettingsContent = '#agy-custom-models-section,#agy-modal-overlay,button,nav,[role="tablist"],article,[role="article"],pre,code,' +
        '[data-testid="conversation-view"],[data-testid="autoscroll-viewport"],[role="log"]';
    function isSettingsContent(node) {
        if (node.closest(nonSettingsContent))
            return false;
        for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
            if (ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true')
                return false;
            const style = window.getComputedStyle(ancestor);
            if (style.display === 'none' || style.visibility === 'hidden')
                return false;
        }
        return true;
    }
    function findRefreshButton(root) {
        return (Array.from(root.querySelectorAll('button')).find((node) => !node.closest('#agy-custom-models-section') &&
            isSettingsContent(node.parentElement || node) &&
            (node.textContent?.trim() === 'Refresh' ||
                /refresh quota/i.test(`${node.getAttribute('aria-label') || ''} ${node.title || ''}`))) || null);
    }
    async function modelsChanged() {
        const restore = captureScrollPosition(document.getElementById('agy-custom-models-section') || document.body);
        fleetEpoch++;
        quotaCache.clear();
        customModelsCache.ts = 0;
        await renderCustomModelsList();
        const mount = findSettingsMount();
        if (mount)
            findRefreshButton(mount)?.click();
        restore();
    }
    function uniqueName(base) {
        let name = base, index = 2;
        while (modelList.some((model) => model.name === name))
            name = `${base}-${index++}`;
        return name;
    }
    function captureScrollPosition(node) {
        const positions = new Map();
        for (let parent = node; parent; parent = parent.parentElement)
            positions.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
        const scrollingElement = document.scrollingElement;
        if (scrollingElement && !positions.has(scrollingElement))
            positions.set(scrollingElement, { top: scrollingElement.scrollTop, left: scrollingElement.scrollLeft });
        return () => {
            for (const [element, position] of positions) {
                if (!element.isConnected)
                    continue;
                element.scrollTop = position.top;
                element.scrollLeft = position.left;
            }
        };
    }
    function openDeleteModelModal(model) {
        const { body, status, close } = openModal('Delete model');
        body.append(element('p', '', `Delete “${model.displayName || model.name}”?`), element('p', 'agy-muted', 'This removes the saved model configuration from this app.'));
        const actions = element('div', 'agy-actions');
        actions.append(button('Cancel', close), button('Delete model', async () => {
            const visibleRows = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]'));
            const deletedIndex = visibleRows.findIndex((row) => row.dataset.modelName === model.name);
            const adjacentNames = [...visibleRows.slice(deletedIndex + 1), ...visibleRows.slice(0, deletedIndex).reverse()]
                .map((row) => row.dataset.modelName);
            setStatus(status, 'Deleting model…');
            requireSuccess(await storageAPI.deleteCustomModel(model.name));
            // The user may have closed this dialog while storage was updating.
            const dialogStillOpen = body.isConnected;
            if (dialogStillOpen)
                close();
            const focusAfterClose = document.activeElement;
            await modelsChanged();
            if (dialogStillOpen && !document.getElementById('agy-modal-overlay') &&
                (document.activeElement === document.body || document.activeElement === focusAfterClose)) {
                const remainingRows = Array.from(document.querySelectorAll('#agy-custom-models-content [data-model-name]'));
                const adjacentRow = adjacentNames.map((name) => remainingRows.find((row) => row.dataset.modelName === name)).find(Boolean);
                const nextFocus = Array.from(adjacentRow?.querySelectorAll('button') || [])
                    .find((button) => button.textContent === 'Delete') || document.getElementById('agy-add-model');
                nextFocus?.focus({ preventScroll: true });
            }
        }, status, true));
        body.append(actions);
    }
    const quotaCache = new Map();
    let fleetEpoch = 0;
    let fleetBusy = false;
    let fleetError = '';
    let fleetCollapsed = false;
    let fleetTargetPool = '';
    try {
        fleetCollapsed = localStorage.getItem('agy_google_fleet_collapsed') === 'true';
    }
    catch { }
    let fleetRefreshing = false;
    let fleetTimer;
    function fleetMembers(models) {
        const members = [];
        for (const model of models) {
            if (model.provider !== 'google-cloudcode' || !Array.isArray(model.googleAccounts))
                continue;
            for (const account of model.googleAccounts) {
                if (!account?.id)
                    continue;
                members.push({ account, owner: model });
            }
        }
        return members;
    }
    function fleetAccounts(models) {
        const rows = new Map();
        for (const member of fleetMembers(models)) {
            const { owner, account } = member;
            const email = (account.email || quotaCache.get(quotaKey(owner, account))?.quota?.email)?.trim();
            // Only a known email identifies a shared account. Unknown memberships stay
            // separate, and grouping never replaces the original owner/account used by actions.
            const key = email ? `email:${email.toLowerCase()}` : `member:${owner.name}:${account.id}`;
            const row = rows.get(key);
            if (row)
                row.members.push(member);
            else
                rows.set(key, { identity: email || account.label || account.id, members: [member] });
        }
        return [...rows.values()];
    }
    function quotaKey(model, account) {
        return JSON.stringify([model.name, model.apiUrl, model.externalModelName, account.id, account.email, account.clientId, account.project, account.authMode, account.cloudCodeEndpoint]);
    }
    async function connectFleetAccount(modelName, replaceAccountId) {
        const { body, status, close } = openModal(replaceAccountId ? 'Reconnect Google account' : 'Add Google account');
        body.append(element('p', 'agy-muted', `Complete Google sign-in in your browser. The account is saved to ${modelName}.`));
        cancelModalOperation = () => { void electron_1.ipcRenderer.invoke('storage:google-login-cancel'); };
        setStatus(status, 'Waiting for Google sign-in…');
        try {
            const result = await electron_1.ipcRenderer.invoke('storage:google-login', { authMode: 'antigravity' });
            if (!body.isConnected)
                return;
            requireSuccess(result);
            if (!result.account)
                throw new Error('Google did not return an account.');
            requireSuccess(await electron_1.ipcRenderer.invoke('storage:google-link-account', { modelName, accountId: result.account.id, ...(replaceAccountId ? { replaceAccountId } : {}) }));
            quotaCache.clear();
            cancelModalOperation = undefined;
            close();
            await modelsChanged();
        }
        catch (error) {
            if (body.isConnected)
                setStatus(status, error instanceof Error ? error.message : String(error), true);
        }
    }
    function removeFleetAccount(account, modelName) {
        const { body, status, close } = openModal('Remove Google account');
        body.append(element('p', '', `Remove ${account.email || account.label || account.id} from ${modelName}? This model will be disabled if no enabled account remains. Other model pools and your IDE login are preserved.`));
        body.append(button('Remove account', async () => {
            requireSuccess(await electron_1.ipcRenderer.invoke('storage:google-remove-account', { modelName, accountId: account.id }));
            quotaCache.clear();
            close();
            await modelsChanged();
        }, status), button('Cancel', close));
    }
    async function runFleetAction(action) {
        if (fleetBusy)
            throw new Error('Wait for the current account change to finish.');
        fleetBusy = true;
        fleetError = '';
        renderGoogleFleet();
        const disabledStates = new Map();
        const roots = document.querySelectorAll('#agy-custom-models-section, #agy-modal-overlay');
        for (const root of roots) {
            for (const control of root.querySelectorAll('button,input,select,textarea')) {
                disabledStates.set(control, control.disabled);
                control.disabled = true;
            }
        }
        try {
            await action();
        }
        catch (error) {
            fleetError = error instanceof Error ? error.message : String(error);
            throw error;
        }
        finally {
            // Keep the lock until fresh records replace the old model/group closures.
            // The button helper also guards controls created during an async rerender.
            try {
                await modelsChanged();
            }
            finally {
                fleetBusy = false;
                for (const [control, wasDisabled] of disabledStates) {
                    if (control.isConnected)
                        control.disabled = wasDisabled;
                }
                renderGoogleFleet();
                void refreshFleetQuotas();
            }
        }
    }
    async function updateFleetAccounts(members, update, updateAvailability = false) {
        // Read current records and save each owner once. A card is a display grouping;
        // its members retain their original IDs, credentials, projects and endpoints.
        const current = await storageAPI.getCustomModels();
        for (const owner of current) {
            const selected = new Set(members.filter((m) => m.owner.name === owner.name).map((m) => m.account.id));
            if (!selected.size || !Array.isArray(owner.googleAccounts))
                continue;
            const accounts = owner.googleAccounts;
            const updated = accounts.map((account) => selected.has(account.id) ? update(account) : account);
            const hadEnabled = accounts.some((account) => account.enabled !== false);
            const hasEnabled = updated.some((account) => account.enabled !== false);
            requireSuccess(await storageAPI.saveCustomModel({
                ...owner,
                googleAccounts: updated,
                ...(updateAvailability ? { enabled: hasEnabled ? (hadEnabled ? owner.enabled : true) : false } : {}),
            }));
        }
    }
    function editFleetLabel(identity, members) {
        const { body, status, close } = openModal('Edit account label');
        body.append(element('p', 'agy-muted', `Update the label for ${identity}. Use a model pool's account editor to change its credentials or project.`));
        const label = field(body, 'Account label', 'agy-fleet-account-label', members[0]?.account.label || '');
        body.append(button('Save account label', async () => {
            await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, label: label.value.trim() })));
            close();
        }, status, true), button('Cancel', close));
    }
    function removeFleetMemberships(identity, members) {
        const { body, status, close } = openModal('Remove account from fleet');
        body.append(element('p', '', `Remove ${identity} from ${members.length} assigned model pool${members.length === 1 ? '' : 's'}?`), element('p', 'agy-muted', 'Model definitions and other accounts are preserved. Pools without enabled accounts will be disabled.'));
        body.append(button('Remove from all pools', async () => {
            await runFleetAction(async () => {
                for (const { owner, account } of members) {
                    requireSuccess(await electron_1.ipcRenderer.invoke('storage:google-remove-account', { modelName: owner.name, accountId: account.id }));
                }
            });
            close();
        }, status), button('Cancel', close));
    }
    function relativeQuotaReset(value) {
        const diff = Date.parse(value) - Date.now();
        if (!Number.isFinite(diff))
            return '';
        if (diff <= 0)
            return 'Reset due · refresh quota';
        const minutes = Math.ceil(diff / 60000);
        if (minutes >= 1440)
            return `Resets in ${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
        if (minutes >= 60)
            return `Resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
        return `Resets in ${minutes}m`;
    }
    function renderPoolQuota(quota, cached) {
        if (cached?.quota?.planTier) {
            const tier = cached.quota.planTier;
            quota.append(element('span', `agy-pool-badge${/\bpro\b/i.test(tier) ? ' agy-plan-pro' : ''}`, tier));
        }
        if (cached?.error) {
            quota.append(element('div', 'agy-status agy-error', cached.error));
            return;
        }
        if (!cached) {
            quota.append(element('span', 'agy-muted', 'Loading quota…'));
            return;
        }
        // The flat snapshot contains every parsed bucket, including groups. Never
        // deduplicate across projects, model pools, or distinct model buckets.
        const buckets = cached.quota?.buckets || [];
        if (!buckets.length) {
            quota.append(element('span', 'agy-muted', 'Quota unavailable — Google returned no buckets.'));
            return;
        }
        const groups = new Map();
        for (const bucket of buckets) {
            const title = bucket.groupName || 'Reported quota';
            groups.set(title, [...(groups.get(title) || []), bucket]);
        }
        for (const [title, buckets] of groups) {
            const group = element('div', 'agy-quota-group');
            group.append(element('div', 'agy-quota-group-title', title));
            for (const bucket of buckets) {
                const block = element('div', 'agy-quota-bucket');
                const fraction = bucket.remainingFraction;
                const known = typeof fraction === 'number' && Number.isFinite(fraction);
                block.dataset.exhausted = String(known && fraction <= 0);
                const title = bucket.displayName || { weekly: 'Weekly limit', five_hour: 'Five-hour limit', daily: 'Daily limit' }[bucket.id] || bucket.id;
                const heading = element('div', 'agy-quota-heading');
                heading.append(element('span', 'agy-muted', title), element('span', 'agy-quota-value', known ? `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}% remaining` : 'Remaining quota unknown'));
                block.append(heading);
                if (known) {
                    const progress = element('progress');
                    progress.max = 1;
                    progress.value = Math.max(0, Math.min(1, fraction));
                    progress.setAttribute('aria-label', `${bucket.groupName || ''} ${title} remaining quota`.trim());
                    block.append(progress);
                }
                if (bucket.resetTime) {
                    const text = relativeQuotaReset(bucket.resetTime);
                    if (text) {
                        const reset = element('div', 'agy-quota-reset', text);
                        reset.title = new Date(bucket.resetTime).toLocaleString();
                        block.append(reset);
                    }
                }
                group.append(block);
            }
            quota.append(group);
        }
    }
    async function refreshFleetQuotas(force = false) {
        if (fleetRefreshing || fleetBusy)
            return;
        const container = document.getElementById('agy-google-account-pool-section');
        if (!container?.isConnected || container.hidden)
            return;
        const members = fleetMembers(modelList).filter(({ owner, account }) => force || Date.now() - (quotaCache.get(quotaKey(owner, account))?.at || 0) >= 120000);
        if (!members.length)
            return;
        const epoch = fleetEpoch;
        fleetRefreshing = true;
        renderGoogleFleet();
        try {
            // A small sequential queue avoids a login or quota request burst on large fleets.
            for (const { account, owner } of members) {
                if (!container.isConnected || fleetEpoch !== epoch || fleetBusy)
                    break;
                const key = quotaKey(owner, account);
                if (!force && Date.now() - (quotaCache.get(key)?.at || 0) < 120000)
                    continue;
                try {
                    const result = await electron_1.ipcRenderer.invoke('storage:google-test-account', { modelName: owner.name, accountId: account.id });
                    requireSuccess(result);
                    if (fleetEpoch === epoch)
                        quotaCache.set(key, { quota: result.quota, at: Date.now() });
                }
                catch (error) {
                    if (fleetEpoch === epoch)
                        quotaCache.set(key, { error: error instanceof Error ? error.message : String(error), at: Date.now() });
                }
            }
        }
        finally {
            fleetRefreshing = false;
            if (container.isConnected)
                renderGoogleFleet();
            if (fleetEpoch !== epoch)
                void refreshFleetQuotas();
        }
    }
    function renderGoogleFleet() {
        const container = document.getElementById('agy-google-account-pool-section');
        if (!container)
            return;
        const restoreScroll = captureScrollPosition(container);
        const rows = fleetAccounts(modelList);
        const hasGoogleModels = modelList.some((model) => model.provider === 'google-cloudcode');
        container.hidden = !hasGoogleModels;
        if (!hasGoogleModels) {
            container.replaceChildren();
            restoreScroll();
            return;
        }
        const keys = new Set(fleetMembers(modelList).map(({ account, owner }) => quotaKey(owner, account)));
        for (const key of quotaCache.keys())
            if (!keys.has(key))
                quotaCache.delete(key);
        const header = element('div', 'agy-toolbar');
        const collapse = button(`${fleetCollapsed ? '▸' : '▾'} Google account fleet · ${rows.length} account${rows.length === 1 ? '' : 's'}`, () => {
            fleetCollapsed = !fleetCollapsed;
            try {
                localStorage.setItem('agy_google_fleet_collapsed', String(fleetCollapsed));
            }
            catch { }
            renderGoogleFleet();
            document.getElementById('agy-fleet-collapse')?.focus({ preventScroll: true });
        });
        collapse.id = 'agy-fleet-collapse';
        collapse.setAttribute('aria-expanded', String(!fleetCollapsed));
        collapse.setAttribute('aria-controls', 'agy-fleet-details');
        header.append(collapse);
        const actions = element('div', 'agy-actions');
        const targetPool = element('select');
        targetPool.id = 'agy-fleet-target-pool';
        targetPool.setAttribute('aria-label', 'Pool for new Google account');
        for (const model of modelList.filter((model) => model.provider === 'google-cloudcode')) {
            const option = element('option', '', model.displayName || model.name);
            option.value = model.name;
            targetPool.append(option);
        }
        if (Array.from(targetPool.options).some((option) => option.value === fleetTargetPool))
            targetPool.value = fleetTargetPool;
        targetPool.onchange = () => { fleetTargetPool = targetPool.value; };
        actions.append(targetPool);
        const add = button('+ Add Account', () => connectFleetAccount(targetPool.value));
        add.id = 'agy-pool-add-account-btn';
        const refresh = button(fleetRefreshing ? 'Refreshing quotas…' : 'Refresh quotas', () => refreshFleetQuotas(true));
        refresh.id = 'agy-fleet-refresh';
        refresh.disabled = fleetRefreshing;
        actions.append(add, refresh);
        header.append(actions);
        const wrap = element('div', 'agy-fleet-details');
        wrap.id = 'agy-fleet-details';
        wrap.hidden = fleetCollapsed;
        const fallback = element('label', 'agy-fleet-fallback');
        const fallbackInput = element('input');
        fallbackInput.type = 'checkbox';
        fallbackInput.id = 'agy-fleet-native-failover';
        const googleModels = modelList.filter((model) => model.provider === 'google-cloudcode');
        const enabledFallbacks = googleModels.filter((model) => model.googlePool?.nativeFailoverEnabled === true).length;
        fallbackInput.checked = enabledFallbacks > 0;
        fallbackInput.indeterminate = enabledFallbacks > 0 && enabledFallbacks < googleModels.length;
        fallback.append(fallbackInput, element('span', '', 'Native Google request fallback'), element('span', 'agy-muted', fallbackInput.indeterminate ? 'Some pools enabled' : fallbackInput.checked ? 'Enabled' : 'Disabled'));
        fallbackInput.addEventListener('change', async () => {
            const enabled = fallbackInput.checked;
            try {
                await runFleetAction(async () => {
                    for (const model of await storageAPI.getCustomModels()) {
                        if (model.provider !== 'google-cloudcode')
                            continue;
                        requireSuccess(await storageAPI.saveCustomModel({
                            ...model, googlePool: { ...(model.googlePool || {}), nativeFailoverEnabled: enabled },
                        }));
                    }
                });
            }
            catch { /* runFleetAction displays the persisted result and error. */ }
        });
        wrap.append(fallback, element('p', 'agy-muted', 'Each model pool keeps its own credentials, project and reported quotas. Preferred accounts are used when eligible; unknown limits are not available credit.'));
        const table = element('table', 'agy-fleet-table');
        table.setAttribute('aria-label', 'Google account fleet');
        const tbody = element('tbody');
        for (const { identity: accountIdentity, members } of rows) {
            const row = element('tr');
            row.dataset.accountIdentity = accountIdentity;
            const cell = element('td');
            const card = element('article', 'agy-fleet-card');
            const cardHeader = element('div', 'agy-fleet-card-header');
            const identity = element('div');
            identity.append(element('div', 'agy-fleet-label', accountIdentity), element('div', 'agy-muted', `${members.length} model pool${members.length === 1 ? '' : 's'}`));
            const labels = [...new Set(members.map(({ account }) => account.label?.trim()).filter((label) => !!label && label !== accountIdentity))];
            if (labels.length)
                identity.append(element('div', 'agy-muted', labels.join(' · ')));
            const activeCount = members.filter(({ account }) => account.enabled !== false).length;
            identity.append(element('span', `agy-fleet-account-state agy-pool-badge${activeCount === 0 ? ' agy-pool-disabled' : ''}`, activeCount === 0 ? 'Disabled' : activeCount === members.length ? 'Enabled' : 'Partially enabled'));
            const accountActions = element('div', 'agy-actions agy-fleet-account-actions');
            accountActions.append(button(activeCount ? 'Disable account' : 'Enable account', async () => {
                await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, enabled: activeCount === 0 }), true));
            }), button('Edit label', () => editFleetLabel(accountIdentity, members)), button('Remove from fleet', () => removeFleetMemberships(accountIdentity, members)));
            cardHeader.append(identity, accountActions);
            card.append(cardHeader);
            const pools = element('div', 'agy-fleet-pools');
            for (const { account, owner } of members) {
                const cached = quotaCache.get(quotaKey(owner, account));
                const pool = element('section', 'agy-fleet-pool');
                pool.setAttribute('role', 'group');
                pool.setAttribute('aria-label', `${owner.displayName || owner.name} account ${account.id}`);
                pool.dataset.modelName = owner.name;
                pool.dataset.accountId = account.id;
                const poolHeading = element('div', 'agy-group-heading');
                const poolIdentity = element('div');
                poolIdentity.append(element('h3', '', owner.displayName || owner.name), element('div', 'agy-muted', [owner.name, `Account: ${account.id}`, account.project ? `Project: ${account.project}` : ''].filter(Boolean).join(' · ')));
                const preferred = owner.googlePool?.preferredAccountId === account.id;
                const enabled = owner.enabled !== false && account.enabled !== false;
                poolHeading.append(poolIdentity, element('span', `agy-pool-badge${preferred ? ' agy-pool-preferred' : ''}`, !enabled ? 'Disabled' : preferred ? 'Preferred' : 'Automatic'));
                pool.append(poolHeading);
                const quota = element('div', 'agy-fleet-quotas');
                renderPoolQuota(quota, cached);
                const rowActions = element('div', 'agy-actions');
                const choose = button(preferred ? 'Automatic' : 'Use preferred', async () => {
                    await runFleetAction(async () => {
                        requireSuccess(await electron_1.ipcRenderer.invoke('storage:google-select-account', { modelName: owner.name, ...(preferred ? {} : { accountId: account.id }) }));
                    });
                });
                choose.disabled = !enabled;
                rowActions.append(choose, account.authMode === 'antigravity' ? button('Reconnect', () => connectFleetAccount(owner.name, account.id)) : button('Edit account', () => openModelModal(owner)), button('Remove', () => removeFleetAccount(account, owner.name)));
                pool.append(quota, rowActions);
                pools.append(pool);
            }
            card.append(pools);
            cell.append(card);
            row.append(cell);
            tbody.append(row);
        }
        table.append(tbody);
        wrap.append(table);
        const status = statusNode();
        setStatus(status, fleetError || (fleetRefreshing ? 'Checking each model pool’s quota…' : ''), !!fleetError);
        container.setAttribute('aria-busy', String(fleetBusy || fleetRefreshing));
        container.replaceChildren(header, status, wrap);
        if (fleetBusy) {
            for (const control of container.querySelectorAll('button,input,select')) {
                if (control !== collapse)
                    control.disabled = true;
            }
        }
        restoreScroll();
    }
    // Taxonomía estándar de especialidades: clave canónica → etiqueta, letra única y colores (modo oscuro).
    const SPECIALTIES = {
        programacion: { label: 'Programación', short: 'P', color: '#34D399', bg: '#064E3B' },
        razonamiento: { label: 'Razonamiento', short: 'R', color: '#A78BFA', bg: '#4C1D95' },
        testeo: { label: 'Testeo & QA', short: 'T', color: '#60A5FA', bg: '#1E3A8A' },
        contexto: { label: 'Gran Contexto', short: 'C', color: '#FBBF24', bg: '#78350F' },
        rapido: { label: 'Velocidad', short: 'V', color: '#22D3EE', bg: '#164E63' },
        general: { label: 'General', short: 'G', color: '#E5E7EB', bg: '#374151' },
    };
    const SPECIALTY_ALIASES = {
        codigo: 'programacion',
        code: 'programacion',
        velocidad: 'rapido',
        fast: 'rapido',
        reasoning: 'razonamiento',
    };
    const SPECIALTY_OPTIONS = [
        ['', 'Sin especialidad'],
        ...Object.entries(SPECIALTIES).map(([key, spec]) => [key, spec.label]),
    ];
    function resolveSpecialtySpec(specialty) {
        if (typeof specialty !== 'string' || !specialty.trim())
            return undefined;
        const normalized = specialty.trim().toLowerCase();
        const canonical = SPECIALTY_ALIASES[normalized] || normalized;
        return SPECIALTIES[canonical];
    }
    function createSpecialtyBadge(specialty, compact = false) {
        const spec = resolveSpecialtySpec(specialty);
        if (!spec)
            return null;
        const badge = document.createElement('span');
        badge.className = 'agy-specialty-badge';
        badge.textContent = compact ? spec.short : spec.label;
        badge.title = spec.label;
        badge.setAttribute('aria-label', spec.label);
        badge.style.cssText = compact
            ? `display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;font-size:10px;font-weight:700;line-height:1;border-radius:9999px;` +
                `margin-left:6px;color:${spec.color};background-color:${spec.bg};border:1px solid ${spec.color}40;vertical-align:middle;flex:none;`
            : `display:inline-block;font-size:10px;font-weight:600;line-height:1.4;padding:1px 7px;border-radius:9999px;` +
                `margin-left:8px;color:${spec.color};background-color:${spec.bg};border:1px solid ${spec.color}40;` +
                `vertical-align:middle;letter-spacing:0.02em;white-space:nowrap;`;
        return badge;
    }
    const GENERATION_STATUS_KEY = 'agy_model_generation_status_v1';
    const GENERATION_TTL_MS = 24 * 60 * 60 * 1000;
    function generationId(model) {
        return [model.provider, model.name, model.externalModelName, model.apiUrl].filter(Boolean).join('|');
    }
    function readGenerationStatuses() {
        try {
            const raw = localStorage.getItem(GENERATION_STATUS_KEY);
            const parsed = raw ? JSON.parse(raw) : undefined;
            return parsed && typeof parsed === 'object' ? parsed : {};
        }
        catch {
            return {};
        }
    }
    function generationEntry(model) {
        if (!model)
            return undefined;
        const entry = readGenerationStatuses()[generationId(model)];
        return entry && typeof entry.at === 'number' && Date.now() - entry.at < GENERATION_TTL_MS
            ? entry
            : undefined;
    }
    function generationSucceeded(model) {
        return generationEntry(model)?.ok === true;
    }
    function generationFailed(model) {
        return generationEntry(model)?.ok === false;
    }
    function rememberGeneration(model, ok) {
        try {
            const statuses = readGenerationStatuses();
            statuses[generationId(model)] = { ok, at: Date.now() };
            const entries = Object.entries(statuses)
                .filter(([, entry]) => typeof entry?.at === 'number' && Date.now() - entry.at < GENERATION_TTL_MS)
                .sort((left, right) => (right[1].at || 0) - (left[1].at || 0))
                .slice(0, 300);
            localStorage.setItem(GENERATION_STATUS_KEY, JSON.stringify(Object.fromEntries(entries)));
        }
        catch {
            /* Private mode or a full store: the dot is optional. */
        }
    }
    function createGenerationDot(model) {
        const dot = document.createElement('span');
        dot.className = 'agy-generation-dot';
        dot.textContent = '·';
        dot.hidden = !generationSucceeded(model);
        if (!dot.hidden)
            dot.title = 'Responde al test de generación';
        return dot;
    }
    // Exact Material Symbols paths shipped by Antigravity for `speed` and `speed_2`.
    // Copied from the app bundle so the marker matches the native model selector.
    const SPEED_PATH = 'M479.04-325.92q33.58-1.08 49.27-24.23L689.64-583.84q8.59-12.93-1.95-23.47t-23.49-1.97L430.15-448.31q-23.54,15.69-25.42,48.27t19.42,53.88t54.88,20.23ZM480-780q39.46,0 75.42,7.15t70.12,22.08q12.15,4.85 24.19,17.31t6.15,23.61q-5.88,11.15-25.42,14.81t-32.31-1.19q-28.08-12.08-57.23-17.92T480-720q-133,0-226.5,93.5T160-400q0,42 11.5,83T204-240H756q23-38 33.5-79T800-404q0-28.31-5.65-58.12t-17.73-57.27q-4.85-12.77-2-24.92t13.46-20.13q9.85-7.25 21.51-4.02t16.5,14.15q17.31,37.69 25.31,74.19T860-405.23q0.62,54.31-12.23,102.65T809.08-208q-7.92,13-22.31,20.5T756-180H204q-16,0-30.19-7.69t-22.88-21.85Q128-249.54 114-296.77T100-400q0-78.38 29.74-147.37t81.19-120.85t120.99-81.82T480-780Zm4.31,295.69Z';
    const SPEED_2_PATH = 'M532.15-348q22.54-22.54 20.73-52.88t-26.73-49.27q-75.92-57.77-156.31-110.96T212.08-667.77q52.85,78 106.42,158.08T428-352q18.08,25.54 49.65,26.23T532.15-348ZM204.62-180q-16.55,0-30.47-7t-22.61-21q-26.08-45.51-39.12-95.3T99.39-405.23q0.62-50.23 15.04-97.85t40.42-91.38l37.61,55.23q-16.62,32-24.85,66.12T159.38-404q0,44 11.12,85.5T204.64-240H756q21-36 32.5-76.5T800-400q0-133-93.5-226.5T480-720q-37,0-72.31,8.62T340-686.77l-56-36.85Q328.16-751 377.65-765.5T480-780q78.94,0 147.89,29.96t120.57,81.58t81.58,120.57T860-400q0,51.07-13.04,99.3t-37.88,91.16q-8.34,14.77-22.75,22.15T756-180H204.62ZM482.08-396.08Z';
    function createFuelIcon(kind) {
        const wrap = document.createElement('span');
        wrap.className = 'agy-fuel-icon';
        wrap.dataset.level = kind;
        wrap.title =
            kind === 'offline'
                ? 'No responde al test de generación'
                : kind === 'empty'
                    ? 'Cuota agotada para este modelo'
                    : 'Cuota baja para este modelo';
        wrap.setAttribute('role', 'img');
        wrap.setAttribute('aria-label', wrap.title);
        wrap.style.cssText =
            `display:inline-flex;align-items:center;flex:none;margin-left:4px;vertical-align:middle;` +
                `color:${kind === 'low' ? '#eab308' : '#ef4444'};`;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 -960 960 960');
        svg.setAttribute('width', '13');
        svg.setAttribute('height', '13');
        svg.setAttribute('fill', 'currentColor');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', kind === 'low' ? SPEED_PATH : SPEED_2_PATH);
        svg.append(path);
        wrap.append(svg);
        return wrap;
    }
    function normalizeModelLabel(text) {
        return text
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
    }
    /** Keeps the dot, the red offline marker, and the order stable in both lists. */
    function updateGenerationIndicators(host, dot, model, ok) {
        rememberGeneration(model, ok);
        dot.hidden = !ok;
        dot.title = ok ? 'Responde al test de generación' : '';
        const fuel = host.querySelector('.agy-fuel-icon[data-level="offline"]');
        if (ok)
            fuel?.remove();
        else if (!fuel)
            dot.insertAdjacentElement('afterend', createFuelIcon('offline'));
    }
    function getModelIcon(model) {
        const text = `${model.name || ''} ${model.displayName || ''} ${model.externalModelName || ''} ${model.provider || ''}`.toLowerCase();
        let iconName = 'spark';
        if (text.includes('deepseek'))
            iconName = 'deepseek';
        else if (text.includes('llama') || text.includes('meta'))
            iconName = 'meta';
        else if (text.includes('qwen'))
            iconName = 'qwen';
        else if (text.includes('glm') || text.includes('zhipu') || text.includes('z-ai'))
            iconName = 'zhipu';
        else if (text.includes('claude') || text.includes('anthropic'))
            iconName = 'claude';
        else if (text.includes('gpt') || text.includes('openai') || text.includes('o1') || text.includes('o3') || text.includes('o4'))
            iconName = 'openai';
        else if (text.includes('gemini') || text.includes('google'))
            iconName = 'gemini';
        else if (text.includes('mistral') || text.includes('codestral'))
            iconName = 'mistral';
        else if (text.includes('groq'))
            iconName = 'groq';
        else if (text.includes('ollama'))
            iconName = 'ollama';
        else if (text.includes('openrouter'))
            iconName = 'openrouter';
        else if (text.includes('opencode') || text.includes('pickle') || text.includes('zen'))
            iconName = 'spark';
        const img = document.createElement('img');
        img.src = `https://unpkg.com/@lobehub/icons-static-svg@latest/icons/${iconName}.svg`;
        img.alt = iconName;
        img.style.cssText = 'width:16px;height:16px;vertical-align:-2px;margin-right:8px;filter:brightness(0) invert(1);display:inline-block;';
        img.onerror = () => { img.style.display = 'none'; };
        return img;
    }
    function getProviderIcon(provider) {
        const p = (provider || '').toLowerCase();
        let iconName = 'spark';
        if (p.includes('openai'))
            iconName = 'openai';
        else if (p.includes('anthropic') || p.includes('claude'))
            iconName = 'anthropic';
        else if (p.includes('openrouter'))
            iconName = 'openrouter';
        else if (p.includes('deepseek'))
            iconName = 'deepseek';
        else if (p.includes('ollama'))
            iconName = 'ollama';
        else if (p.includes('groq'))
            iconName = 'groq';
        else if (p.includes('mistral'))
            iconName = 'mistral';
        else if (p.includes('google') || p.includes('gemini'))
            iconName = 'gemini';
        else if (p.includes('opencode') || p.includes('pickle'))
            iconName = 'github';
        const img = document.createElement('img');
        img.src = `https://unpkg.com/@lobehub/icons-static-svg@latest/icons/${iconName}.svg`;
        img.alt = provider;
        img.style.cssText = 'width:18px;height:18px;vertical-align:middle;margin-right:8px;filter:brightness(0) invert(1);display:inline-block;';
        img.onerror = () => { img.style.display = 'none'; };
        return img;
    }
    async function renderCustomModelsList() {
        const target = document.getElementById('agy-custom-models-content');
        if (!target)
            return;
        const version = ++renderVersion;
        try {
            const [models, diag] = await Promise.all([
                storageAPI.getCustomModels(),
                electron_1.ipcRenderer.invoke('storage:get-diagnostics').catch(() => null),
            ]);
            const providerLimits = diag?.providerLimits || {};
            if (version !== renderVersion || !target.isConnected)
                return;
            const restoreScroll = captureScrollPosition(target);
            modelList = models;
            renderGoogleFleet();
            void refreshFleetQuotas();
            const content = document.createDocumentFragment();
            const groups = new Map();
            for (const model of models) {
                if (searchTerm &&
                    !`${model.displayName} ${model.name} ${model.externalModelName} ${model.provider}`
                        .toLowerCase()
                        .includes(searchTerm))
                    continue;
                const key = `${model.provider}\n${model.apiUrl}`;
                groups.set(key, [...(groups.get(key) || []), model]);
            }
            if (!groups.size)
                content.append(element('p', 'agy-muted', models.length
                    ? 'No models match this search.'
                    : 'Add a provider model, discover a local server, or import a configuration to get started.'));
            for (const models of groups.values()) {
                const first = models[0];
                const group = element('section', 'agy-group');
                const header = element('div', 'agy-group-heading');
                const heading = element('div');
                const h3 = element('h3', '', ' ' +
                    first.provider +
                    ' · ' +
                    models.filter((model) => model.enabled !== false).length +
                    '/' +
                    models.length +
                    ' ' +
                    tr('habilitados', 'enabled'));
                h3.prepend(getProviderIcon(first.provider));
                h3.append(createInfoIcon(first.apiUrl || first.provider));
                heading.append(h3);
                const groupStatus = statusNode();
                const connectionDots = new Map();
                const actions = element('div', 'agy-actions');
                actions.append(button(tr('Descubrir modelos', 'Discover models'), () => openModelModal(first, 'discover'), groupStatus));
                actions.append(button(tr('Probar generación', 'Test all generation'), async () => {
                    let responding = 0;
                    for (const [index, model] of models.entries()) {
                        setStatus(groupStatus, `Testing ${index + 1}/${models.length}: ${model.displayName || model.name}`);
                        try {
                            const result = await storageAPI.testModelGeneration(model);
                            const ok = !!result?.success;
                            if (ok)
                                responding++;
                            const dot = connectionDots.get(model.name);
                            if (dot?.parentElement)
                                updateGenerationIndicators(dot.parentElement, dot, model, ok);
                            else
                                rememberGeneration(model, ok);
                        }
                        catch {
                            rememberGeneration(model, false);
                            const dot = connectionDots.get(model.name);
                            if (dot?.parentElement)
                                updateGenerationIndicators(dot.parentElement, dot, model, false);
                        }
                    }
                    setStatus(groupStatus, `${responding}/${models.length} respondieron el test de generación.`);
                }, groupStatus));
                const allEnabled = models.every((model) => model.enabled !== false);
                actions.append(button(allEnabled ? tr('Deshabilitar grupo', 'Disable group') : tr('Habilitar grupo', 'Enable group'), async () => {
                    for (const model of models)
                        requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: !allEnabled }));
                    await modelsChanged();
                }, groupStatus));
                header.append(heading, actions);
                const groupCard = element('div', 'agy-group-card');
                group.append(header, groupStatus, groupCard);
                for (const model of models) {
                    const row = element('div', 'agy-row');
                    row.dataset.modelName = model.name;
                    row.dataset.enabled = String(model.enabled !== false);
                    const info = element('div', 'agy-row-info');
                    const headLine = element('div', 'agy-row-head');
                    const modelTitle = element('strong', '', model.displayName || model.name);
                    modelTitle.prepend(getModelIcon(model));
                    const generationDot = createGenerationDot(model);
                    modelTitle.append(...[generationDot, generationFailed(model) ? createFuelIcon('offline') : null].filter(Boolean));
                    connectionDots.set(model.name, generationDot);
                    headLine.append(modelTitle);
                    if (model.externalModelName) {
                        headLine.append(element('span', 'agy-row-model-id', model.externalModelName));
                    }
                    info.append(headLine);
                    const limitMeta = element('div', 'agy-limit-meta');
                    const rowBadge = createSpecialtyBadge(model.specialty);
                    if (rowBadge) {
                        rowBadge.style.marginLeft = '0';
                        limitMeta.append(rowBadge);
                    }
                    if (model.supportsThinking)
                        limitMeta.append(element('span', 'agy-limit-chip', tr('Razonamiento', 'Reasoning')));
                    if (model.supportsVision)
                        limitMeta.append(element('span', 'agy-limit-chip', tr('Visión', 'Vision')));
                    const ctxTokens = typeof model.contextWindow === 'number' && model.contextWindow > 0 ? model.contextWindow : undefined;
                    const outTokens = typeof model.maxOutputTokens === 'number' && model.maxOutputTokens > 0 ? model.maxOutputTokens : undefined;
                    if (ctxTokens) {
                        const ctxText = ctxTokens >= 1000000 ? `${Math.round(ctxTokens / 1000000)}M ctx` : `${Math.round(ctxTokens / 1024)}K ctx`;
                        limitMeta.append(element('span', 'agy-limit-chip', ctxText));
                    }
                    if (outTokens) {
                        const outText = outTokens >= 1024 ? `${Math.round(outTokens / 1024)}K ${tr('salida', 'out')}` : `${outTokens} ${tr('salida', 'out')}`;
                        limitMeta.append(element('span', 'agy-limit-chip', outText));
                    }
                    if (limitMeta.childElementCount > 0)
                        info.append(limitMeta);
                    if (model.nativePickerAvailable === false)
                        info.append(element('div', 'agy-muted', typeof model.nativePickerError === 'string' ? model.nativePickerError :
                            'Not currently available in the native model picker. Direct API access remains available.'));
                    const rowStatus = statusNode();
                    info.append(rowStatus);
                    const actions = element('div', 'agy-actions');
                    actions.append(button(tr('Probar', 'Test generation'), () => openGenerationTest(model, (ok) => updateGenerationIndicators(modelTitle, generationDot, model, ok)), rowStatus), button(tr('Editar', 'Edit'), () => openModelModal(model, 'edit'), rowStatus), button(tr('Duplicar', 'Duplicate'), () => openModelModal(model, 'duplicate'), rowStatus), ...(model.supportsThinking === false
                        ? []
                        : [
                            button(tr('Variantes', 'Effort variants'), () => {
                                const { body, status, close } = openModal(tr('Crear variantes de razonamiento', 'Create reasoning variants'));
                                body.append(element('p', 'agy-muted', tr('Crea tres copias con esfuerzo de razonamiento bajo, medio y alto. El proveedor debe soportar razonamiento. Las credenciales y modelos existentes se conservan.', 'Creates three copies with low, medium and high reasoning effort. The provider must support reasoning. For Google and Anthropic formats the thinking budgets are 1,024 / 4,096 / 8,192 tokens; output limits increase if needed to fit the budget. Existing models and credentials are preserved.')));
                                body.append(button(tr('Crear tres variantes', 'Create three variants'), async () => {
                                    requireSuccess(await electron_1.ipcRenderer.invoke('storage:create-effort-variants', model.name));
                                    close();
                                    await modelsChanged();
                                }, status, true));
                            }, rowStatus),
                        ]), button(model.enabled === false ? tr('Habilitar', 'Enable') : tr('Deshabilitar', 'Disable'), async () => {
                        requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: model.enabled === false }));
                        await modelsChanged();
                    }, rowStatus), button(tr('Eliminar', 'Delete'), () => openDeleteModelModal(model), rowStatus));
                    info.append(actions);
                    // Indicador derecho de límite de uso real reportado por el proveedor (mismo estilo que Modelos Gemini).
                    const isLocal = ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'localai', 'tabby', 'textgen', 'litellm', 'aphrodite'].includes(model.provider);
                    const snap = providerLimits[(model.provider || '').toLowerCase()];
                    const usageWrap = element('div', 'agy-row-usage');
                    let pctValue = null;
                    let pctLabel = '—';
                    let tone = 'muted';
                    let usageTitle = tr('Límite del proveedor · sin medición en esta sesión aún', 'Provider limit · no measurement in this session yet');
                    if (isLocal) {
                        pctValue = 100;
                        pctLabel = 'Local';
                        tone = 'ok';
                        usageTitle = snap?.requestsUsed
                            ? tr(`Ejecución local (GPU/RAM) · ${snap.requestsUsed} solicitudes en esta sesión`, `Local runtime · ${snap.requestsUsed} requests this session`)
                            : tr('Ejecución local (GPU/RAM) · sin límite de cuota remoto', 'Local runtime (GPU/RAM) · no remote quota limit');
                    }
                    else if (snap?.rateLimited) {
                        pctValue = 0;
                        pctLabel = '0%';
                        tone = 'critical';
                        usageTitle = formatResetEta(snap.resetAt) || tr('Límite alcanzado (HTTP 429)', 'Rate limit reached (HTTP 429)');
                    }
                    else if (snap?.limitRequests && snap.remainingRequests !== undefined) {
                        pctValue = Math.round((snap.remainingRequests / snap.limitRequests) * 100);
                        pctLabel = `${pctValue}%`;
                        tone = pctValue <= 5 ? 'critical' : pctValue <= 20 ? 'warn' : 'ok';
                        usageTitle =
                            formatResetEta(snap.resetAt) ||
                                `${snap.remainingRequests}/${snap.limitRequests} ${tr('solicitudes restantes', 'requests remaining')}`;
                    }
                    else if (snap?.limitTokens && snap.remainingTokens !== undefined) {
                        pctValue = Math.round((snap.remainingTokens / snap.limitTokens) * 100);
                        pctLabel = `${pctValue}%`;
                        tone = pctValue <= 5 ? 'critical' : pctValue <= 20 ? 'warn' : 'ok';
                        usageTitle = formatResetEta(snap.resetAt) || tr('Límite de tokens reportado por el proveedor', 'Token limit reported by provider');
                    }
                    else if (snap?.requestsUsed) {
                        usageTitle = tr(`${snap.requestsUsed} solicitudes en esta sesión · el proveedor no envió cabeceras de cuota`, `${snap.requestsUsed} requests this session · provider did not send quota headers`);
                    }
                    usageWrap.title = usageTitle;
                    const pctSpan = element('span', 'agy-row-usage-pct', pctLabel);
                    if (pctValue === null || isLocal)
                        pctSpan.dataset.muted = 'true';
                    const ring = createCompactUsageRing(pctValue, tone);
                    ring.setAttribute('class', 'agy-row-usage-ring');
                    usageWrap.append(pctSpan, ring);
                    row.append(info, usageWrap);
                    groupCard.append(row);
                }
                content.append(group);
            }
            target.replaceChildren(content);
            restoreScroll();
        }
        catch (error) {
            setStatus(target, error instanceof Error ? error.message : 'Could not load custom models.', true);
        }
    }
    async function openModelModal(existing, mode = 'edit') {
        const { body, status, close } = openModal(mode === 'duplicate'
            ? 'Duplicate model'
            : mode === 'discover'
                ? 'Discover provider models'
                : existing
                    ? 'Edit model'
                    : 'Add custom model');
        try {
            const presets = await storageAPI.getPresets();
            if (!body.isConnected)
                return;
            const providers = [...presets];
            if (existing && !providers.some((preset) => preset.id === existing.provider))
                providers.push({
                    id: existing.provider,
                    label: existing.provider,
                    defaultUrl: existing.apiUrl,
                    apiFormat: existing.apiFormat || 'openai',
                    keyRequired: false,
                });
            if (!providers.length)
                throw new Error('Provider presets are unavailable. Close this dialog and try again.');
            const provider = selectField(body, 'Provider', 'agy-provider', providers.map((preset) => [preset.id, preset.label]), existing?.provider || providers[0].id);
            const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
            const apiUrl = field(body, 'API URL', 'agy-api-url', existing?.apiUrl || preset().defaultUrl, 'url');
            const workersHint = element('p', 'agy-muted', 'Cloudflare: replace ACCOUNT_ID in the API URL with your 32-character Account ID. Use the Workers AI API token template, or keep your existing authentication headers. Model discovery verifies catalog access; generation is not tested.');
            body.append(workersHint);
            function workersConnection() {
                if (provider.value === 'workers-ai')
                    return true;
                try {
                    const url = new URL(apiUrl.value);
                    return url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\//.test(url.pathname);
                }
                catch {
                    return false;
                }
            }
            const updateWorkersHint = () => {
                workersHint.hidden = !workersConnection();
            };
            apiUrl.addEventListener('input', updateWorkersHint);
            updateWorkersHint();
            const apiKey = field(body, 'API key', 'agy-api-key', existing?.apiKey === 'none' ? '' : existing?.apiKey || '', 'password');
            apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
            const opencodeAuth = selectField(body, 'OpenCode authentication', 'agy-opencode-auth', [['auth', 'API key'], ['noAuth', 'Keyless request']], existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth');
            const opencodeHint = element('p', 'agy-muted', 'OpenCode may restrict keyless free models to its own app. If the service rejects this client, add an API key or choose another model/provider.');
            body.append(opencodeHint);
            const isOpencode = () => ['opencode', 'zen'].includes(provider.value) || (() => {
                try {
                    const url = new URL(apiUrl.value);
                    return url.origin === 'https://opencode.ai' && !/\/(?:zen|inference)\/go\//.test(url.pathname);
                }
                catch {
                    return false;
                }
            })();
            const keylessOpencode = () => isOpencode() && opencodeAuth.value === 'noAuth';
            const updateOpencodeAuth = () => {
                opencodeAuth.closest('label').hidden = !isOpencode();
                opencodeHint.hidden = !isOpencode();
                apiKey.closest('label').hidden = provider.value === 'google-cloudcode' || keylessOpencode();
            };
            opencodeAuth.addEventListener('change', updateOpencodeAuth);
            apiUrl.addEventListener('input', updateOpencodeAuth);
            updateOpencodeAuth();
            const apiFormat = selectField(body, 'API format', 'agy-api-format', [
                ['openai', 'OpenAI compatible'],
                ['responses', 'OpenAI Responses'],
                ['anthropic', 'Anthropic Messages'],
                ['google', 'Google Gemini'],
            ], existing?.apiFormat || preset().apiFormat);
            const grid = element('div', 'agy-grid');
            const modelId = field(grid, 'Provider model ID', 'agy-model-id', mode === 'discover' ? '' : existing?.externalModelName || '');
            const displayName = field(grid, 'Display name', 'agy-display-name', mode === 'duplicate'
                ? `${existing?.displayName || existing?.externalModelName || ''} copy`
                : mode === 'discover'
                    ? ''
                    : existing?.displayName || '');
            body.append(grid);
            const name = field(body, 'Configuration name (unique)', 'agy-model-name', mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : mode === 'discover' ? '' : existing?.name || '');
            name.placeholder = 'Generated from provider and model ID when left blank';
            const description = field(body, 'Description', 'agy-description', String(existing?.description || ''));
            const specialty = selectField(body, 'Especialidad / Fortaleza', 'agy-specialty', SPECIALTY_OPTIONS, typeof existing?.specialty === 'string' && SPECIALTIES[existing.specialty] ? existing.specialty : '');
            const googleConfig = element('div');
            googleConfig.id = 'agy-google-account-config';
            const googleProject = field(googleConfig, 'Default Cloud Code project (optional)', 'agy-google-project', String(existing?.googleProject || ''));
            const initialPool = existing?.googlePool;
            const poolGrid = element('div', 'agy-grid');
            const poolStrategy = selectField(poolGrid, 'Account selection', 'agy-google-pool-strategy', [
                ['round-robin', 'Round robin'],
                ['least-loaded', 'Least loaded'],
                ['quota', 'Remaining quota'],
                ['adaptive', 'Adaptive health and load'],
            ], initialPool?.strategy || 'least-loaded');
            const poolConcurrency = field(poolGrid, 'Maximum requests per account', 'agy-google-pool-concurrency', String(initialPool?.maxConcurrency || 2), 'number');
            const poolCooldown = field(poolGrid, 'Account cooldown (milliseconds)', 'agy-google-pool-cooldown', String(initialPool?.cooldownMs || 60000), 'number');
            const nativeFailover = selectField(poolGrid, 'Native Google request fallback', 'agy-google-native-failover', [['false', 'Off'], ['true', 'Use this pool for matching native models']], String(initialPool?.nativeFailoverEnabled === true));
            googleConfig.append(poolGrid);
            googleConfig.append(element('p', 'agy-muted', 'Optional fallback uses this saved Google account pool only when a native request for the exact provider model fails. It does not change your signed-in IDE account.'));
            const readAccounts = createGoogleAccountPanel(googleConfig, Array.isArray(existing?.googleAccounts) ? existing.googleAccounts : [], existing?.name);
            const updateGoogleVisibility = () => {
                const isGoogle = provider.value === 'google-cloudcode';
                googleConfig.hidden = !isGoogle;
                updateOpencodeAuth();
                apiFormat.closest('label').hidden = isGoogle;
            };
            updateGoogleVisibility();
            body.append(googleConfig);
            const advanced = element('details');
            advanced.append(element('summary', '', 'Advanced settings'));
            const advancedGrid = element('div', 'agy-grid');
            const effort = selectField(advancedGrid, 'Reasoning effort', 'agy-reasoning-effort', ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((value) => [
                value,
                value || 'Provider default',
            ]), String(existing?.reasoningEffort || ''));
            const thinking = field(advancedGrid, 'Thinking budget (tokens)', 'agy-thinking-budget', existing?.thinkingBudget != null ? String(existing.thinkingBudget) : '', 'number');
            const compactionEffort = selectField(advancedGrid, 'Compaction reasoning effort', 'agy-compaction-effort', ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => [
                value,
                value || 'Use normal model settings',
            ]), String(existing?.compactionReasoningEffort || ''));
            advancedGrid.append(element('p', 'agy-muted', 'Only recognized IDE continuation summaries use this effort. Choose low for faster summaries, or none if your model supports disabling reasoning. Normal chat keeps its settings.'));
            const maxOutput = field(advancedGrid, 'Maximum output tokens', 'agy-max-output', existing?.maxOutputTokens != null ? String(existing.maxOutputTokens) : '', 'number');
            const context = field(advancedGrid, 'Context window (tokens)', 'agy-context-window', existing?.contextWindow != null ? String(existing.contextWindow) : '', 'number');
            const compactionThreshold = field(advancedGrid, 'IDE compaction threshold (%)', 'agy-compaction-threshold', existing?.compactionThresholdPercent != null ? String(existing.compactionThresholdPercent) : '', 'number');
            compactionThreshold.min = '10';
            compactionThreshold.max = '90';
            compactionThreshold.placeholder = 'IDE default';
            advancedGrid.append(element('p', 'agy-muted', 'Optional, 10–90% of the actual context window in new tokens since the previous checkpoint. Native counts may differ from provider totals. With many tools, start at 50%; higher values can trim older history before a full checkpoint. Leave blank for IDE defaults. The threshold is capped to reserve the model output limit plus 1,024 tokens. Set accurate context and output limits, then fully quit and reopen the IDE; the model cache may take an additional turn to refresh.'));
            advancedGrid.append(element('p', 'agy-muted', 'IDE 2.5.5 needs at least 50,000 input tokens after those reserves. Its native picker may show a compatibility context, for example 90,000 for a real 85,000-token model. Your saved context and provider limit remain 85,000 in that example, and the custom checkpoint policy uses that real limit.'));
            const timeout = field(advancedGrid, 'Request timeout (milliseconds)', 'agy-timeout', existing?.timeout != null ? String(existing.timeout) : '', 'number');
            const retries = field(advancedGrid, 'Maximum retries (0–5)', 'agy-max-retries', existing?.maxRetries != null ? String(existing.maxRetries) : '', 'number');
            retries.max = '5';
            const vision = selectField(advancedGrid, 'Image input', 'agy-vision', [
                ['', 'Auto detect'],
                ['true', 'Supported'],
                ['false', 'Unsupported'],
            ], existing?.supportsVision == null ? '' : String(existing.supportsVision));
            const rawUrl = selectField(advancedGrid, 'Endpoint path', 'agy-raw-url', [
                ['false', 'Normalize for provider'],
                ['true', 'Use exactly as entered'],
            ], String(existing?.rawUrl === true));
            const tls = selectField(advancedGrid, 'TLS certificates', 'agy-tls', [
                ['false', 'Verify certificates'],
                ['true', 'Allow self-signed certificates'],
            ], String(existing?.allowUnauthorized === true));
            const enabled = selectField(advancedGrid, 'Model state', 'agy-enabled', [
                ['true', 'Enabled'],
                ['false', 'Disabled'],
            ], mode === 'discover' ? 'true' : String(existing?.enabled !== false));
            const initialNativeRoles = Array.isArray(existing?.nativeRoles) ? existing.nativeRoles : [];
            const initialHasOrch = initialNativeRoles.includes('orchestrator');
            const initialHasExec = initialNativeRoles.includes('executor');
            const nativeRoles = selectField(advancedGrid, 'Orchestrator / Executor dropdowns', 'agy-native-roles', [
                ['', 'Off (default)'],
                ['orchestrator', 'Orchestrator only'],
                ['executor', 'Executor only'],
                ['orchestrator,executor', 'Orchestrator and Executor'],
            ], initialHasOrch && initialHasExec
                ? 'orchestrator,executor'
                : initialHasOrch
                    ? 'orchestrator'
                    : initialHasExec
                        ? 'executor'
                        : '');
            advancedGrid.append(element('p', 'agy-muted', 'Optional opt-in to advertise this model in the native Orchestrator Model and/or Executor Model dropdowns on CCPA-routed accounts. Accounts routed to AICode do not list custom models in those dropdowns.'));
            advanced.append(advancedGrid);
            const fallbacks = field(advanced, 'Fallback model configuration names (comma separated)', 'agy-fallback-models', Array.isArray(existing?.fallbackModels) ? existing.fallbackModels.join(', ') : '');
            const headers = jsonField(advanced, 'Custom headers (JSON)', 'agy-custom-headers', existing?.customHeaders);
            const extraBody = jsonField(advanced, 'Additional request fields (JSON)', 'agy-extra-body', existing?.extraBody);
            const systemPrompt = textAreaField(advanced, 'System prompt (added after Antigravity’s own instructions)', 'agy-system-prompt', existing?.systemPrompt, 'For example: Always answer in Turkish.');
            const breaker = existing?.circuitBreaker;
            const breakerGrid = element('div', 'agy-grid');
            const breakerEnabled = selectField(breakerGrid, 'Circuit breaker', 'agy-breaker-enabled', [
                ['', 'Default'],
                ['true', 'Enabled'],
                ['false', 'Disabled'],
            ], breaker?.enabled == null ? '' : String(breaker.enabled));
            const breakerThreshold = field(breakerGrid, 'Failures before cooldown', 'agy-breaker-threshold', breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '', 'number');
            const breakerCooldown = field(breakerGrid, 'Cooldown (milliseconds)', 'agy-breaker-cooldown', breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '', 'number');
            advanced.append(breakerGrid);
            body.append(advanced);
            const discovery = element('div', 'agy-discovery');
            const discoveryFilter = element('div');
            discoveryFilter.hidden = true;
            const discoverySearch = field(discoveryFilter, 'Search provider models', 'agy-discovery-search', '', 'search');
            discoverySearch.placeholder = 'Filter by model name or ID';
            discoverySearch.addEventListener('input', () => showChoices());
            let choices = [];
            const selected = new Set();
            function hasWorkersAuthentication(customHeaders) {
                const authentication = Object.fromEntries(Object.entries(customHeaders || {}).map(([key, value]) => [
                    key.toLowerCase(),
                    typeof value === 'string' ? value.trim() : '',
                ]));
                return !!((apiKey.value.trim() && apiKey.value.trim() !== 'none') ||
                    authentication.authorization ||
                    (authentication['x-auth-key'] && authentication['x-auth-email']));
            }
            function connection() {
                const endpoint = validUrl(apiUrl.value);
                const customHeaders = readJson(headers, 'Custom headers');
                if (workersConnection()) {
                    if (!/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1(?:\/chat\/completions)?\/?$/i.test(new URL(endpoint).pathname))
                        throw new Error('Replace ACCOUNT_ID in the Cloudflare API URL with your 32-character Account ID.');
                    if (apiFormat.value !== 'openai')
                        throw new Error('Cloudflare Workers AI requires the OpenAI compatible API format.');
                    if (!hasWorkersAuthentication(customHeaders))
                        throw new Error('Enter a Cloudflare Workers AI API token or authentication headers.');
                }
                return {
                    provider: provider.value,
                    apiUrl: endpoint,
                    apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
                    apiFormat: apiFormat.value,
                    name: existing?.name,
                    allowUnauthorized: tls.value === 'true',
                    externalModelName: modelId.value.trim(),
                    customHeaders,
                    rawUrl: rawUrl.value === 'true',
                    ...(provider.value === 'google-cloudcode'
                        ? {
                            googleAccounts: readAccounts(),
                            googleProject: googleProject.value.trim(),
                            googlePool: {
                                ...initialPool,
                                preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId) ? initialPool?.preferredAccountId : undefined,
                                strategy: poolStrategy.value,
                                nativeFailoverEnabled: nativeFailover.value === 'true',
                                maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                                cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
                            },
                        }
                        : {}),
                };
            }
            function modelConfig(id, title, localName) {
                if (!id.trim() || /\s/.test(id.trim()))
                    throw new Error('Enter a model ID without spaces.');
                if (preset().keyRequired && !keylessOpencode() && !apiKey.value.trim() && !workersConnection())
                    throw new Error('Enter an API key for this provider.');
                if (provider.value === 'google-cloudcode' && !readAccounts().some((account) => account.enabled !== false))
                    throw new Error('Add and enable at least one Google account.');
                const maxRetries = readNumber(retries, 'Maximum retries');
                if (maxRetries != null && maxRetries > 5)
                    throw new Error('Maximum retries cannot exceed 5.');
                const compactionThresholdPercent = readNumber(compactionThreshold, 'IDE compaction threshold', 10);
                if (compactionThresholdPercent != null && compactionThresholdPercent > 90)
                    throw new Error('IDE compaction threshold cannot exceed 90%.');
                if (compactionThresholdPercent != null && !context.value.trim())
                    throw new Error('Set the actual context window before configuring the IDE compaction threshold.');
                const customHeaders = readJson(headers, 'Custom headers');
                if (customHeaders && Object.values(customHeaders).some((value) => typeof value !== 'string'))
                    throw new Error('Custom header values must be strings.');
                return {
                    ...(mode === 'edit' && existing ? existing : {}),
                    ...connection(),
                    name: localName || name.value.trim() || uniqueName(`models/${provider.value}/${id}`),
                    provider: provider.value,
                    apiUrl: apiUrl.value.trim(),
                    apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
                    externalModelName: id.trim(),
                    displayName: title || id.trim(),
                    description: description.value.trim(),
                    specialty: specialty.value || undefined,
                    enabled: enabled.value === 'true',
                    nativeRoles: nativeRoles.value
                        ? nativeRoles.value.split(',')
                        : undefined,
                    apiFormat: apiFormat.value,
                    googleAccounts: provider.value === 'google-cloudcode' ? readAccounts() : undefined,
                    googleProject: provider.value === 'google-cloudcode' ? googleProject.value.trim() || undefined : undefined,
                    googlePool: provider.value === 'google-cloudcode'
                        ? {
                            ...initialPool,
                            preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId) ? initialPool?.preferredAccountId : undefined,
                            strategy: poolStrategy.value,
                            nativeFailoverEnabled: nativeFailover.value === 'true',
                            maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                            cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
                        }
                        : undefined,
                    reasoningEffort: effort.value || undefined,
                    compactionReasoningEffort: compactionEffort.value || undefined,
                    compactionThresholdPercent,
                    thinkingBudget: readNumber(thinking, 'Thinking budget'),
                    maxOutputTokens: readNumber(maxOutput, 'Maximum output tokens', 1),
                    contextWindow: readNumber(context, 'Context window', 1),
                    timeout: readNumber(timeout, 'Timeout', 1),
                    maxRetries,
                    fallbackModels: fallbacks.value
                        .split(',')
                        .map((value) => value.trim())
                        .filter(Boolean),
                    customHeaders,
                    extraBody: readJson(extraBody, 'Additional request fields'),
                    systemPrompt: systemPrompt.value.trim() || undefined,
                    supportsVision: vision.value === '' ? undefined : vision.value === 'true',
                    rawUrl: rawUrl.value === 'true',
                    allowUnauthorized: tls.value === 'true',
                    circuitBreaker: breakerEnabled.value || breakerThreshold.value || breakerCooldown.value
                        ? {
                            enabled: breakerEnabled.value !== 'false',
                            failureThreshold: readNumber(breakerThreshold, 'Failure threshold', 1),
                            cooldownMs: readNumber(breakerCooldown, 'Cooldown', 1),
                        }
                        : undefined,
                    ...(existing?.name && mode === 'edit'
                        ? { originalName: existing.name }
                        : existing?.name
                            ? { copyFrom: existing.name }
                            : {}),
                };
            }
            function showChoices() {
                discovery.replaceChildren();
                discoveryFilter.hidden = !choices.length;
                if (!choices.length)
                    return;
                const query = discoverySearch.value.trim().toLowerCase();
                const visible = choices.filter((model) => `${model.displayName || ''} ${model.id}`.toLowerCase().includes(query));
                const toolbar = element('div', 'agy-actions');
                const count = element('span', 'agy-muted', `${visible.length} of ${choices.length} models · ${selected.size} selected`);
                toolbar.append(count, button(query ? 'Select filtered' : 'Select all', () => {
                    for (const model of visible)
                        selected.add(model.id);
                    showChoices();
                }, status), button('Clear selection', () => {
                    selected.clear();
                    showChoices();
                }, status));
                discovery.append(toolbar);
                if (!visible.length)
                    discovery.append(element('p', 'agy-muted', 'No provider models match this search.'));
                for (const model of visible) {
                    const label = element('label', 'agy-choice');
                    const checkbox = element('input');
                    checkbox.type = 'checkbox';
                    checkbox.checked = selected.has(model.id);
                    checkbox.addEventListener('change', () => {
                        if (checkbox.checked)
                            selected.add(model.id);
                        else
                            selected.delete(model.id);
                        count.textContent = `${visible.length} of ${choices.length} models · ${selected.size} selected`;
                    });
                    label.append(checkbox, element('span', '', model.displayName && model.displayName !== model.id ? `${model.displayName} · ${model.id}` : model.id));
                    discovery.append(label);
                }
            }
            const actions = element('div', 'agy-actions');
            actions.append(button('Test connection', async () => {
                setStatus(status, 'Testing…');
                const result = requireSuccess(await storageAPI.testModelConnection(connection()));
                setStatus(status, result.message || 'Connection successful.');
            }, status), button('Test generation (may incur charges)', async () => {
                setStatus(status, 'Sending a short generation test…');
                const result = requireSuccess(await storageAPI.testModelGeneration(connection()));
                setStatus(status, result.message || 'Generation succeeded.');
            }, status), button('Fetch provider models', async () => {
                setStatus(status, 'Fetching models…');
                const result = await storageAPI.discoverModels(connection());
                requireSuccess(result);
                choices = result.models || [];
                discoverySearch.value = '';
                selected.clear();
                showChoices();
                setStatus(status, choices.length
                    ? 'Select models below, then choose Add selected.'
                    : 'This provider returned no models. You can enter a model ID manually.');
            }, status), button('Save model', async () => {
                requireSuccess(await storageAPI.saveCustomModel(modelConfig(modelId.value, displayName.value.trim())));
                await modelsChanged();
                close();
            }, status, true));
            body.append(actions, discoveryFilter, discovery);
            body.append(button('Add selected', async () => {
                if (!selected.size)
                    throw new Error('Select at least one model from the fetched list.');
                let saved = 0;
                for (const choice of choices.filter((model) => selected.has(model.id))) {
                    const prior = modelList.find((model) => model.provider === provider.value &&
                        model.apiUrl === apiUrl.value.trim() &&
                        model.externalModelName === choice.id);
                    const config = modelConfig(choice.id, choice.displayName || choice.id, prior?.name || uniqueName(`models/${provider.value}/${choice.id}`));
                    // Prefer explicit form overrides; otherwise retain the catalog's advertised limits/capabilities.
                    for (const key of ['contextWindow', 'maxOutputTokens', 'supportsVision', 'supportsThinking']) {
                        if (config[key] === undefined && choice[key] !== undefined)
                            config[key] = choice[key];
                    }
                    if (typeof config.contextWindow === 'number' &&
                        typeof config.maxOutputTokens === 'number' &&
                        config.maxOutputTokens >= config.contextWindow &&
                        !maxOutput.value.trim()) {
                        config.maxOutputTokens = config.contextWindow > 1 ? config.contextWindow - 1 : undefined;
                    }
                    delete config.originalName;
                    if (prior)
                        config.originalName = prior.name;
                    else if (existing?.name)
                        config.copyFrom = existing.name;
                    requireSuccess(await storageAPI.saveCustomModel(config));
                    saved++;
                }
                await modelsChanged();
                setStatus(status, `Saved ${saved} models.`);
            }, status));
            provider.addEventListener('change', () => {
                apiUrl.value = preset().defaultUrl;
                apiFormat.value = preset().apiFormat;
                apiKey.value = '';
                apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
                updateWorkersHint();
                choices = [];
                selected.clear();
                discoverySearch.value = '';
                showChoices();
                updateGoogleVisibility();
            });
        }
        catch (error) {
            setStatus(status, error instanceof Error ? error.message : 'Could not open model settings.', true);
        }
    }
    async function openImportExport(kind) {
        const { body, status } = openModal(kind === 'export' ? 'Export models' : 'Import models');
        body.append(element('p', 'agy-muted', kind === 'export'
            ? 'Credentials are removed from this export. Add API keys on the destination device.'
            : 'Paste a model configuration as JSON or an exported base64 string. Existing configurations are merged by name.'));
        const input = jsonField(body, 'Configuration', 'agy-config-json', undefined);
        input.rows = 14;
        if (kind === 'export') {
            input.readOnly = true;
            try {
                input.value = JSON.stringify(await electron_1.ipcRenderer.invoke('storage:export-custom-models'), null, 2);
            }
            catch (error) {
                setStatus(status, String(error), true);
            }
            const actions = element('div', 'agy-actions');
            actions.append(button('Select all', () => {
                input.focus();
                input.select();
            }, status), button('Copy JSON', async () => {
                await navigator.clipboard.writeText(input.value);
                setStatus(status, 'Configuration copied.');
            }, status));
            body.append(actions);
        }
        else {
            const file = field(body, 'Or choose a JSON file', 'agy-import-file', '', 'file');
            file.accept = '.json,application/json';
            file.addEventListener('change', async () => {
                try {
                    const selected = file.files?.[0];
                    if (!selected)
                        return;
                    if (selected.size > 2 * 1024 * 1024)
                        throw new Error('Configuration files must be smaller than 2 MB.');
                    input.value = await selected.text();
                }
                catch (error) {
                    setStatus(status, String(error), true);
                }
            });
            body.append(button('Import configuration', async () => {
                if (!input.value.trim())
                    throw new Error('Paste a configuration or choose a file first.');
                const result = requireSuccess(await electron_1.ipcRenderer.invoke('storage:import-custom-models', input.value.trim()));
                await modelsChanged();
                setStatus(status, `Imported ${result.count ?? 0} models. Add any missing API keys before use.`);
            }, status, true));
        }
    }
    async function discoverLocal() {
        const { body, status } = openModal('Local model servers');
        setStatus(status, 'Checking Ollama, LM Studio and llama.cpp on this computer…');
        try {
            const result = (await electron_1.ipcRenderer.invoke('storage:discover-local'));
            requireSuccess(result);
            if (!body.isConnected)
                return;
            setStatus(status, result.servers?.length
                ? 'Choose a server to configure its models.'
                : 'No local model servers were found. Start a server or add its URL manually.');
            for (const server of result.servers || []) {
                const row = element('div', 'agy-row');
                row.append(element('span', '', `${server.provider} · ${server.models.length} models`), element('div', 'agy-muted', server.apiUrl), button('Configure', () => openModelModal({ name: '', provider: server.provider, apiUrl: server.apiUrl, apiKey: 'none', externalModelName: '' }, 'discover'), status));
                body.append(row);
            }
        }
        catch (error) {
            setStatus(status, String(error), true);
        }
    }
    function openGenerationTest(model, onResult) {
        const { body, status } = openModal('Test model generation');
        body.append(element('p', '', `Model: ${model.displayName || model.externalModelName || model.name}`));
        body.append(element('p', 'agy-muted', 'Sends one “Reply with OK.” request with a 1024-token output limit using this model’s saved settings. Your provider may charge for the request. No conversation content is sent.'));
        body.append(button('Run generation test', async () => {
            setStatus(status, 'Sending a short generation test…');
            try {
                const result = requireSuccess(await storageAPI.testModelGeneration(model));
                onResult?.(true);
                setStatus(status, result.message || 'Generation succeeded.');
            }
            catch (error) {
                onResult?.(false);
                throw error;
            }
        }, status, true));
    }
    async function openDiagnostics() {
        const { body, status } = openModal('Proxy diagnostics');
        body.append(element('p', 'agy-muted', 'Measured requests from this proxy process only; restarting clears the history. Up to 200 completed requests are retained. Prompts, responses, URLs and credentials are not recorded. Gateway requests have separate history in its dashboard.'));
        const summary = element('div');
        summary.id = 'agy-diagnostics-summary';
        const search = field(body, 'Filter by model or provider', 'agy-diagnostics-search');
        const recent = element('div');
        const list = element('div');
        list.id = 'agy-diagnostics-requests';
        const output = element('textarea');
        output.id = 'agy-diagnostics-export';
        output.readOnly = true;
        output.rows = 8;
        output.hidden = true;
        output.setAttribute('aria-label', 'Exported diagnostic metadata');
        let snapshot;
        const token = (value) => (typeof value === 'number' ? value.toLocaleString() : 'unknown');
        const render = () => {
            if (!snapshot)
                return;
            const s = snapshot.summary;
            summary.replaceChildren(element('p', '', `${s.requests} completed · ${snapshot.active} active · ${s.succeeded} succeeded · ${s.failed} failed · ${s.cancelled} cancelled`));
            summary.append(element('p', 'agy-muted', s.measuredRequests
                ? `Provider-reported tokens: ${token(s.measuredInputRequests ? s.inputTokens : undefined)} input · ${token(s.measuredOutputRequests ? s.outputTokens : undefined)} output · ${token(s.measuredCachedRequests ? s.cachedTokens : undefined)} cached. Usage received for ${s.measuredRequests} of ${s.requests} requests; totals exclude unknown usage.`
                : 'Token usage: unknown. No provider-reported usage received yet.'));
            recent.replaceChildren();
            if (snapshot.recentModels.length)
                recent.append(element('p', 'agy-muted', `Recently used: ${snapshot.recentModels.join(' · ')}`));
            list.replaceChildren();
            const query = search.value.trim().toLowerCase();
            const rows = snapshot.requests.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(query));
            if (!rows.length)
                list.append(element('p', 'agy-muted', 'No matching requests recorded.'));
            for (const r of rows) {
                const row = element('div', 'agy-row');
                row.append(element('strong', '', `${r.model} · ${r.provider}`));
                row.append(element('div', 'agy-muted', `${new Date(r.timestamp).toLocaleTimeString()} · ${r.outcome}${r.status ? ` (HTTP ${r.status})` : ''} · ${r.latencyMs} ms · ${r.kind === 'generation-test' ? 'generation test' : r.stream ? 'streaming' : 'request'}`));
                row.append(element('div', 'agy-muted', `Tokens: ${token(r.inputTokens)} input · ${token(r.outputTokens)} output · ${token(r.cachedTokens)} cached`));
                list.append(row);
            }
        };
        const refresh = async () => {
            snapshot = await electron_1.ipcRenderer.invoke('storage:get-diagnostics');
            requireSuccess(snapshot);
            if (body.isConnected)
                render();
        };
        search.addEventListener('input', render);
        const actions = element('div', 'agy-actions');
        actions.append(button('Refresh diagnostics', refresh, status), button('Export diagnostics', () => {
            output.value = JSON.stringify(snapshot, null, 2);
            output.hidden = false;
            output.focus();
            output.select();
        }, status), button('Clear diagnostic history', async () => {
            requireSuccess(await electron_1.ipcRenderer.invoke('storage:clear-diagnostics'));
            output.value = '';
            output.hidden = true;
            await refresh();
        }, status));
        body.append(summary, recent, actions, output, list);
        await refresh();
    }
    async function openGateway() {
        const { body, status } = openModal('Remote gateway');
        try {
            const saved = (await electron_1.ipcRenderer.invoke('storage:get-gateway'));
            if (!body.isConnected)
                return;
            body.append(element('p', 'agy-muted', 'Connect to your proxy gateway to import its model aliases and open its management dashboard.'));
            const url = field(body, 'Gateway URL', 'agy-gateway-url', saved?.url || '', 'url');
            const token = field(body, 'Gateway token', 'agy-gateway-token', saved?.token || '', 'password');
            const dashboard = field(body, 'Dashboard URL (optional)', 'agy-dashboard-url', saved?.dashboardUrl || '', 'url');
            const config = () => ({
                url: validUrl(url.value),
                token: token.value.trim(),
                dashboardUrl: dashboard.value.trim() ? validUrl(dashboard.value) : '',
            });
            const save = async () => {
                requireSuccess(await electron_1.ipcRenderer.invoke('storage:save-gateway', config()));
            };
            const actions = element('div', 'agy-actions');
            actions.append(button('Save connection', async () => {
                await save();
                setStatus(status, 'Gateway connection saved.');
            }, status, true), button('Test gateway', async () => {
                setStatus(status, 'Connecting…');
                const result = requireSuccess(await electron_1.ipcRenderer.invoke('storage:test-gateway', config()));
                setStatus(status, result.message || 'Gateway reachable and authentication accepted.');
            }, status), button('Import model aliases', async () => {
                await save();
                const result = requireSuccess(await electron_1.ipcRenderer.invoke('storage:import-gateway-models'));
                await modelsChanged();
                setStatus(status, `Imported ${result.count ?? 0} gateway models.`);
            }, status), button('Open dashboard', async () => {
                await save();
                requireSuccess(await electron_1.ipcRenderer.invoke('storage:open-gateway-dashboard'));
            }, status));
            body.append(actions);
        }
        catch (error) {
            setStatus(status, String(error), true);
        }
    }
    function findSettingsMount() {
        // Desktop settings are a modal over /c/...; older layouts use a settings route.
        // A chat span saying "MCP" is not evidence that the settings page is open.
        const settingsRoot = Array.from(document.querySelectorAll('[role="dialog"][aria-label="Settings"],[role="dialog"][aria-label="Configuración"],.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]')).find(isSettingsContent);
        const settingsRoute = /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
        const root = settingsRoot || (settingsRoute ? document.body : null);
        if (!root)
            return null;
        const headings = Array.from(root.querySelectorAll('h1,h2,h3,h4,[role="heading"],div,span'));
        const heading = headings.find((node) => node.children.length === 0 &&
            /^(Other\s+models|Otros\s+modelos|Models\s*(?:&|and)\s*Usage|Model Settings|Models|Modelos|API Keys|Claves API|MCP Servers|MCP)$/i.test(node.textContent?.trim() || '') &&
            isSettingsContent(node));
        if (heading) {
            const section = heading.closest('section');
            if (section && root.contains(section))
                return section;
            const panel = heading.closest('[role="tabpanel"]');
            if (panel && root.contains(panel))
                return panel;
            let content = heading;
            while (content.parentElement && content.parentElement !== root) {
                if (content.parentElement.classList.contains('overflow-y-auto'))
                    return content;
                content = content.parentElement;
            }
            const fallback = heading.parentElement?.parentElement || heading.parentElement;
            return fallback && root.contains(fallback) ? fallback : root;
        }
        const refresh = findRefreshButton(root);
        const legacy = refresh?.parentElement?.parentElement?.parentElement;
        if (legacy &&
            root.contains(legacy) &&
            isSettingsContent(legacy) &&
            /MCP|Model Context Protocol/i.test(legacy.textContent || ''))
            return legacy;
        return null;
    }
    function createCompactUsageRing(percent, tone) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 20 20');
        svg.setAttribute('class', 'agy-oup-ring');
        const r = 7.2;
        const c = 2 * Math.PI * r;
        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        bg.setAttribute('cx', '10');
        bg.setAttribute('cy', '10');
        bg.setAttribute('r', String(r));
        bg.setAttribute('fill', 'none');
        bg.setAttribute('stroke', 'rgba(255,255,255,0.14)');
        bg.setAttribute('stroke-width', '2.1');
        svg.append(bg);
        if (percent !== null) {
            const clamped = Math.max(0, Math.min(100, percent));
            const fg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            fg.setAttribute('cx', '10');
            fg.setAttribute('cy', '10');
            fg.setAttribute('r', String(r));
            fg.setAttribute('fill', 'none');
            fg.setAttribute('stroke', tone === 'critical' ? '#ef4444' : tone === 'warn' ? '#f59e0b' : tone === 'ok' ? '#4ade80' : '#71717a');
            fg.setAttribute('stroke-width', '2.1');
            fg.setAttribute('stroke-linecap', 'round');
            fg.setAttribute('stroke-dasharray', `${c.toFixed(2)}`);
            fg.setAttribute('stroke-dashoffset', `${(c * (1 - clamped / 100)).toFixed(2)}`);
            fg.setAttribute('transform', 'rotate(-90 10 10)');
            svg.append(fg);
        }
        return svg;
    }
    function formatResetEta(resetAt) {
        if (!resetAt || resetAt <= Date.now())
            return '';
        const mins = Math.max(1, Math.round((resetAt - Date.now()) / 60000));
        if (mins < 60)
            return tr(`Se restablece en ${mins}m`, `Resets in ${mins}m`);
        const hours = Math.floor(mins / 60);
        const remM = mins % 60;
        if (hours < 24)
            return tr(`Se restablece en ${hours}h ${remM}m`, `Resets in ${hours}h ${remM}m`);
        const days = Math.floor(hours / 24);
        const remH = hours % 24;
        return tr(`Se restablece en ${days}d ${remH}h`, `Resets in ${days}d ${remH}h`);
    }
    async function populateOtherUsagePopover(popover) {
        popover.replaceChildren(element('div', 'agy-oup-header', tr('Uso (otros)', 'Usage (other)')), element('div', 'agy-oup-sub', tr('Consultando límites reales…', 'Loading real limits…')));
        try {
            const [models, diag] = await Promise.all([
                storageAPI.getCustomModels(),
                electron_1.ipcRenderer.invoke('storage:get-diagnostics').catch(() => null),
            ]);
            if (!popover.isConnected)
                return;
            const limits = diag?.providerLimits || {};
            const enabled = models.filter((m) => m.enabled !== false);
            popover.replaceChildren(element('div', 'agy-oup-header', tr('Uso (otros)', 'Usage (other)')));
            if (!enabled.length) {
                popover.append(element('div', 'agy-oup-sub', tr('No hay modelos externos habilitados.', 'No enabled external models.')));
                return;
            }
            const byProvider = new Map();
            for (const m of enabled) {
                const key = (m.provider || 'custom').toLowerCase();
                byProvider.set(key, [...(byProvider.get(key) || []), m]);
            }
            const localSet = new Set(['ollama', 'lmstudio', 'llamacpp', 'vllm', 'localai', 'tabby', 'textgen', 'litellm', 'aphrodite']);
            const providerDisplay = (id) => id === 'opencode'
                ? 'OpenCode'
                : id === 'openrouter'
                    ? 'OpenRouter'
                    : id === 'ollama'
                        ? 'Ollama (Local)'
                        : id === 'google-cloudcode'
                            ? 'Google Cloud Code'
                            : id.charAt(0).toUpperCase() + id.slice(1);
            for (const [provider, list] of byProvider.entries()) {
                const group = element('div', 'agy-oup-group');
                const title = element('div', 'agy-oup-title', providerDisplay(provider));
                title.prepend(getProviderIcon(provider));
                group.append(title);
                const snap = limits[provider];
                const isLocal = localSet.has(provider);
                const row = element('div', 'agy-oup-row');
                const left = element('div', 'agy-oup-left');
                const right = element('div', 'agy-oup-right');
                if (isLocal) {
                    left.append(element('div', 'agy-oup-label', tr('Ejecución local (GPU/RAM)', 'Local runtime (GPU/RAM)')), element('div', 'agy-oup-sub', snap?.requestsUsed
                        ? tr(`${snap.requestsUsed} solicitudes en esta sesión`, `${snap.requestsUsed} requests this session`)
                        : tr(`${list.length} modelos locales listos`, `${list.length} local models ready`)));
                    right.append(element('span', '', tr('Local', 'Local')), createCompactUsageRing(100, 'ok'));
                }
                else if (snap && snap.rateLimited) {
                    const eta = formatResetEta(snap.resetAt) || tr('Límite alcanzado (HTTP 429)', 'Rate limit reached (HTTP 429)');
                    left.append(element('div', 'agy-oup-label', tr('Límite del proveedor', 'Provider rate limit')), element('div', 'agy-oup-sub', eta));
                    right.append(element('span', '', tr('0% restante', '0% left')), createCompactUsageRing(0, 'critical'));
                }
                else if (snap && snap.limitRequests && snap.remainingRequests !== undefined) {
                    const pct = Math.round((snap.remainingRequests / snap.limitRequests) * 100);
                    const tone = pct <= 5 ? 'critical' : pct <= 20 ? 'warn' : 'ok';
                    left.append(element('div', 'agy-oup-label', tr('Límite de solicitudes', 'Request limit')), element('div', 'agy-oup-sub', formatResetEta(snap.resetAt) || `${snap.remainingRequests}/${snap.limitRequests} ${tr('restantes', 'left')}`));
                    right.append(element('span', '', `${pct}% ${tr('restante', 'left')}`), createCompactUsageRing(pct, tone));
                }
                else if (snap && snap.limitTokens && snap.remainingTokens !== undefined) {
                    const pct = Math.round((snap.remainingTokens / snap.limitTokens) * 100);
                    const tone = pct <= 5 ? 'critical' : pct <= 20 ? 'warn' : 'ok';
                    left.append(element('div', 'agy-oup-label', tr('Límite de tokens', 'Token limit')), element('div', 'agy-oup-sub', formatResetEta(snap.resetAt) || tr('Reportado por API', 'Reported by API')));
                    right.append(element('span', '', `${pct}% ${tr('restante', 'left')}`), createCompactUsageRing(pct, tone));
                }
                else {
                    const anyOffline = list.some((m) => generationFailed(m));
                    const reqs = snap?.requestsUsed || 0;
                    left.append(element('div', 'agy-oup-label', tr('Límite por proveedor (free/API)', 'Provider rate limit (free/API)')), element('div', 'agy-oup-sub', snap?.rateLimitHits
                        ? tr(`${snap.rateLimitHits} bloqueos 429 · ${reqs} reqs`, `${snap.rateLimitHits} 429 hits · ${reqs} reqs`)
                        : reqs > 0
                            ? tr(`${reqs} reqs en sesión · API sin cabecera de cuota`, `${reqs} session reqs · no quota header`)
                            : tr('Sin uso aún · se mide al enviar solicitudes', 'No usage yet · measured on requests')));
                    right.append(element('span', '', anyOffline ? tr('Con fallos', 'Errors') : tr('Activo', 'Active')), createCompactUsageRing(anyOffline ? 25 : null, anyOffline ? 'warn' : 'muted'));
                }
                row.append(left, right);
                group.append(row);
                popover.append(group);
            }
        }
        catch (error) {
            popover.replaceChildren(element('div', 'agy-oup-header', tr('Uso (otros)', 'Usage (other)')), element('div', 'agy-oup-sub', String(error)));
        }
    }
    function injectCustomModelsSection() {
        const mount = findSettingsMount();
        const existing = document.getElementById('agy-custom-models-section');
        if (existing && mount && existing.parentElement === mount)
            return;
        existing?.remove();
        if (!mount)
            return;
        installStyles();
        const section = element('section');
        section.id = 'agy-custom-models-section';
        section.setAttribute('aria-label', tr('Modelos personalizados', 'Custom Models'));
        const header = element('div', 'agy-toolbar');
        const title = element('h2', '', tr('Modelos personalizados', 'Custom Models'));
        title.append(createInfoIcon(tr('Conexiones con proveedores externos, modelos locales (Ollama) y pasarelas remotas.', 'Provider connections, local models and remote gateways.')));
        const addModel = button(tr('Agregar modelo', 'Add model'), () => openModelModal(), undefined, true);
        addModel.id = 'agy-add-model';
        header.append(title, addModel);
        const actions = element('div', 'agy-actions');
        actions.append(button(tr('Descubrir locales', 'Discover local'), discoverLocal), button(tr('Importar', 'Import'), () => openImportExport('import')), button(tr('Exportar', 'Export'), () => openImportExport('export')), button(tr('Pasarela remota', 'Remote gateway'), openGateway), button(tr('Diagnóstico', 'Diagnostics'), openDiagnostics));
        const search = field(section, tr('Buscar modelos', 'Search models'), 'agy-model-search', searchTerm, 'search');
        search.placeholder = tr('Buscar por nombre, ID o proveedor', 'Search by name, model ID or provider');
        search.addEventListener('input', () => {
            searchTerm = search.value.trim().toLowerCase();
            void renderCustomModelsList();
        });
        const content = element('div');
        content.id = 'agy-custom-models-content';
        const fleet = element('div', 'agy-fleet');
        fleet.id = 'agy-google-account-pool-section';
        fleet.setAttribute('aria-label', tr('Flota de cuentas Google y cuotas', 'Google account fleet and quotas'));
        fleet.hidden = true;
        const status = statusNode();
        status.id = 'agy-main-status';
        section.prepend(header, actions);
        section.append(status, fleet, content);
        mount.append(section);
        void renderCustomModelsList();
    }
    let pickerSpecialties = new Map();
    let pickerModels = new Map();
    let pickerQuotas = new Map();
    let pickerQuotaFetchedAt = 0;
    let pickerQuotaFetching = false;
    let pickerSearch;
    let pickerWatchdog;
    function pickerVisible(menu) {
        if (!menu.isConnected)
            return false;
        for (let node = menu; node; node = node.parentElement) {
            if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.getAttribute('data-state') === 'closed')
                return false;
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden')
                return false;
        }
        return true;
    }
    function checkModelPickerSearch() {
        if (pickerSearch) {
            // React can replace the native menu's children (and our search box with
            // them) without detaching the menu element itself, so presence of the
            // box is part of the liveness check.
            if (pickerVisible(pickerSearch.menu) && pickerSearch.menu.querySelector('.agy-model-search-box')) {
                pickerSearch.update();
                return;
            }
            pickerSearch.cleanup();
            pickerSearch = undefined;
        }
        const menus = Array.from(document.querySelectorAll('[role="menu"], [role="listbox"]'));
        const menu = menus.find((candidate) => {
            if (!pickerVisible(candidate) || candidate.closest('#agy-modal-overlay, #agy-custom-models-section') ||
                candidate.parentElement?.closest('[role="menu"], [role="listbox"]') ||
                candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content]'))
                return false;
            const trigger = document.getElementById(candidate.getAttribute('aria-labelledby') || '');
            if (trigger?.closest('[role="menuitem"], [role="menuitemradio"]'))
                return false;
            const leaves = Array.from(candidate.querySelectorAll('*')).filter((node) => !node.children.length);
            const labels = leaves.map((node) => node.textContent?.trim() || '').filter(Boolean);
            return labels.slice(0, 2).some((label) => /^(Model|Modelo)$/i.test(label)) && labels.some((label) => /^(?:View\s+Usage|Ver\s+uso|Ver\s+consumo)$/i.test(label));
        });
        if (!menu)
            return;
        installStyles();
        const refreshQuotas = async () => {
            if (pickerQuotaFetching || Date.now() - pickerQuotaFetchedAt < 15000)
                return;
            pickerQuotaFetching = true;
            try {
                const result = (await electron_1.ipcRenderer.invoke('storage:get-model-quota-markers'));
                if (result?.ok === true && Array.isArray(result.markers)) {
                    pickerQuotas = new Map(result.markers.flatMap((marker) => {
                        if (typeof marker?.label !== 'string' || (marker.level !== 'low' && marker.level !== 'empty'))
                            return [];
                        const key = normalizeModelLabel(marker.label);
                        return key ? [[key, marker.level]] : [];
                    }));
                }
            }
            catch {
                /* Native picker still works without quota markers. */
            }
            finally {
                pickerQuotaFetching = false;
                pickerQuotaFetchedAt = Date.now();
                if (pickerSearch?.menu === menu)
                    pickerSearch.update();
            }
        };
        void refreshQuotas();
        const box = element('div', 'agy-model-search-box');
        const input = element('input', 'agy-model-search-input');
        input.type = 'search';
        input.placeholder = 'Search models…';
        input.setAttribute('aria-label', 'Search models');
        const empty = element('div', 'agy-model-no-results', 'No matching models');
        empty.hidden = true;
        const testButton = element('button', 'agy-model-test-button', 'Test generation');
        testButton.type = 'button';
        const searchRow = element('div', 'agy-model-search-row');
        searchRow.append(input, testButton);
        box.append(searchRow);
        const header = Array.from(menu.querySelectorAll('*')).find((node) => !node.children.length && /^(Model|Modelo)$/i.test(node.textContent?.trim() || ''));
        if (/^Modelo$/i.test(header?.textContent?.trim() || '')) {
            input.placeholder = 'Buscar modelos…';
            input.setAttribute('aria-label', 'Buscar modelos');
            empty.textContent = 'No hay modelos coincidentes';
            testButton.textContent = 'Probar generación';
        }
        (header || menu).insertAdjacentElement(header ? 'afterend' : 'afterbegin', box);
        box.after(empty);
        const displays = new Map();
        // Aditivo: añade píldoras propias y oculta etiquetas nativas (new/notice) solo con una clase CSS.
        const matchSpecialty = (text) => {
            for (const [label, specialty] of pickerSpecialties)
                if (text === label || text.startsWith(`${label} (`))
                    return specialty;
            return undefined;
        };
        const findPickerModel = (text) => {
            for (const [label, model] of pickerModels)
                if (text === label || text.startsWith(`${label} (`))
                    return model;
            return undefined;
        };
        const decorateSpecialties = () => {
            if (!pickerSpecialties.size && !pickerModels.size && !pickerQuotas.size)
                return;
            for (const node of items()) {
                const leaves = Array.from(node.querySelectorAll('*')).filter((leaf) => !leaf.children.length &&
                    !leaf.classList.contains('agy-specialty-badge') &&
                    !leaf.classList.contains('agy-generation-dot') &&
                    !leaf.classList.contains('agy-picker-meta') &&
                    !leaf.closest('.agy-picker-icon') &&
                    !leaf.closest('.agy-fuel-icon'));
                const label = leaves.find((leaf) => matchSpecialty(leaf.textContent?.trim() || '') || findPickerModel(leaf.textContent?.trim() || ''));
                const headText = (label || node).textContent?.trim() || '';
                const effortGroup = node.querySelector('[data-testid="model-selector-effort-group"]');
                const effortValue = effortGroup?.nextElementSibling;
                const nameAnchor = (effortGroup && effortValue && effortValue.tagName === 'SPAN' ? effortValue : effortGroup) ||
                    node.querySelector('span.truncate.text-xs') ||
                    label;
                const specialty = matchSpecialty(headText);
                if (specialty) {
                    for (const leaf of leaves) {
                        if (leaf !== label && /^(new|notice)$/i.test(leaf.textContent?.trim() || '') &&
                            !leaf.classList.contains('agy-hide-native-badge'))
                            leaf.classList.add('agy-hide-native-badge');
                    }
                }
                let badge = node.querySelector('.agy-specialty-badge');
                if (!specialty)
                    badge?.remove();
                else if (!badge)
                    badge = createSpecialtyBadge(specialty, true) || undefined;
                const model = findPickerModel(headText);
                let pickerIcon = node.querySelector('.agy-picker-icon');
                if (!model)
                    pickerIcon?.remove();
                else {
                    if (!pickerIcon) {
                        pickerIcon = element('span', 'agy-picker-icon');
                        pickerIcon.append(getModelIcon(model));
                        // Alinear el icono en la misma columna que los iconos nativos de Gemini/Claude
                        const nativeRef = Array.from(menu.querySelectorAll('[role="menuitem"] svg, [role="menuitemradio"] svg')).find((svg) => !svg.closest('.agy-picker-icon, .agy-fuel-icon, .agy-model-search-box, .agy-other-usage-item'));
                        const iconTarget = label || nameAnchor;
                        if (iconTarget && iconTarget.parentElement)
                            iconTarget.before(pickerIcon);
                        else
                            node.prepend(pickerIcon);
                        if (nativeRef) {
                            const targetLeft = nativeRef.getBoundingClientRect().left;
                            const currentLeft = pickerIcon.getBoundingClientRect().left;
                            const delta = currentLeft - targetLeft;
                            if (delta > 2 && delta < 36) {
                                pickerIcon.style.marginLeft = `-${Math.round(delta)}px`;
                            }
                        }
                    }
                }
                let dot = node.querySelector('.agy-generation-dot');
                if (!model)
                    dot?.remove();
                else {
                    if (!dot)
                        dot = createGenerationDot(model);
                    const ok = generationSucceeded(model);
                    dot.hidden = !ok;
                    dot.title = ok ? 'Responde al test de generación' : '';
                }
                // Native effort items split the label ("Gemini 4 Argon" + "Medium"), so
                // normalize the visible text before looking up the quota marker.
                const quotaText = leaves
                    .filter((leaf) => {
                    const text = leaf.textContent?.trim() || '';
                    return !!text && !/^(new|notice)$/i.test(text);
                })
                    .map((leaf) => (leaf.textContent || '').trim())
                    .join(' ');
                const quotaLevel = pickerQuotas.get(normalizeModelLabel(quotaText));
                const fuelLevel = model && generationFailed(model) ? 'offline' : quotaLevel;
                let fuel = node.querySelector('.agy-fuel-icon');
                if (!fuelLevel)
                    fuel?.remove();
                else if (!fuel || fuel.dataset.level !== fuelLevel) {
                    const next = createFuelIcon(fuelLevel);
                    if (fuel)
                        fuel.replaceWith(next);
                    fuel = next;
                }
                let meta = node.querySelector('.agy-picker-meta');
                const ctxWindow = model && typeof model.contextWindow === 'number' && model.contextWindow > 0 ? model.contextWindow : 0;
                if (!ctxWindow)
                    meta?.remove();
                else {
                    const ctxLabel = ctxWindow >= 1000000 ? `${Math.round(ctxWindow / 1000000)}M` : `${Math.round(ctxWindow / 1024)}K`;
                    if (!meta)
                        meta = element('span', 'agy-picker-meta', ctxLabel);
                    else if (meta.textContent !== ctxLabel)
                        meta.textContent = ctxLabel;
                }
                // Order: name, test dot, quota meter, specialty bubble, context window.
                const indicators = [dot, fuel, badge, meta].filter(Boolean);
                if (!indicators.length)
                    continue;
                if (nameAnchor)
                    nameAnchor.after(...indicators);
                else
                    node.append(...indicators);
            }
        };
        void storageAPI
            .getCustomModels()
            .then((models) => {
            pickerSpecialties = new Map(models
                .filter((model) => !!resolveSpecialtySpec(model.specialty))
                .map((model) => [String(model.displayName || model.name), String(model.specialty)]));
            pickerModels = new Map(models.flatMap((model) => [model.displayName, model.name, model.externalModelName]
                .filter((label) => typeof label === 'string' && !!label)
                .map((label) => [label, model])));
            if (pickerSearch?.menu === menu)
                pickerSearch.update();
        })
            .catch(() => undefined);
        const usageItem = Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button'))
            .find((node) => !node.closest('.agy-model-search-box') && /^(?:View\s+Usage|Ver\s+uso|Ver\s+consumo)$/i.test(node.textContent?.trim() || ''));
        let otherUsageBtn;
        let otherUsagePopover;
        let hidePopoverTimer;
        if (usageItem && !menu.querySelector('.agy-other-usage-item')) {
            // Clonar el ítem nativo "Ver uso" para conservar exactamente su altura, tipografía, padding y alineación.
            const cloned = usageItem.cloneNode(true);
            cloned.classList.add('agy-other-usage-item');
            cloned.removeAttribute('id');
            cloned.removeAttribute('data-highlighted');
            cloned.removeAttribute('aria-controls');
            cloned.setAttribute('aria-expanded', 'false');
            const walker = document.createTreeWalker(cloned, NodeFilter.SHOW_TEXT);
            let replacedText = false;
            for (let t = walker.nextNode(); t; t = walker.nextNode()) {
                if (t.textContent && /^(?:View\s+Usage|Ver\s+uso|Ver\s+consumo)$/i.test(t.textContent.trim())) {
                    t.textContent = isSpanishUi() ? 'Ver uso (otros)' : 'View Usage (other)';
                    replacedText = true;
                    break;
                }
            }
            if (!replacedText)
                cloned.textContent = isSpanishUi() ? 'Ver uso (otros)' : 'View Usage (other)';
            otherUsageBtn = cloned;
            const popover = element('div', 'agy-other-usage-popover');
            popover.hidden = true;
            otherUsagePopover = popover;
            document.body.append(popover);
            const positionPopover = () => {
                const menuRect = menu.getBoundingClientRect();
                const btnRect = cloned.getBoundingClientRect();
                const width = 300;
                const spaceRight = window.innerWidth - menuRect.right - 10;
                const left = spaceRight >= width ? menuRect.right + 6 : Math.max(8, menuRect.left - width - 6);
                const top = Math.max(12, Math.min(window.innerHeight - 260, btnRect.top - 120));
                popover.style.left = `${Math.round(left)}px`;
                popover.style.top = `${Math.round(top)}px`;
            };
            const showPopover = () => {
                if (hidePopoverTimer) {
                    clearTimeout(hidePopoverTimer);
                    hidePopoverTimer = undefined;
                }
                cloned.setAttribute('aria-expanded', 'true');
                if (popover.hidden) {
                    popover.hidden = false;
                    positionPopover();
                    void populateOtherUsagePopover(popover);
                }
                else {
                    positionPopover();
                }
            };
            const scheduleHide = () => {
                if (hidePopoverTimer)
                    clearTimeout(hidePopoverTimer);
                hidePopoverTimer = setTimeout(() => {
                    popover.hidden = true;
                    cloned.setAttribute('aria-expanded', 'false');
                }, 180);
            };
            cloned.addEventListener('mouseenter', showPopover);
            cloned.addEventListener('mouseleave', scheduleHide);
            cloned.addEventListener('pointerdown', (event) => event.stopPropagation());
            cloned.addEventListener('click', (event) => {
                event.stopPropagation();
                event.preventDefault();
                showPopover();
            });
            popover.addEventListener('mouseenter', () => {
                if (hidePopoverTimer) {
                    clearTimeout(hidePopoverTimer);
                    hidePopoverTimer = undefined;
                }
            });
            popover.addEventListener('mouseleave', scheduleHide);
            popover.addEventListener('pointerdown', (event) => event.stopPropagation());
            popover.addEventListener('click', (event) => event.stopPropagation());
            usageItem.after(cloned);
        }
        const items = () => Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button'))
            .filter((node) => !node.parentElement?.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
            !node.closest('.agy-model-search-box') &&
            !node.classList.contains('agy-other-usage-item') &&
            !/^(?:View\s+Usage|Ver\s+uso|Ver\s+consumo)/i.test(node.textContent?.trim() || ''));
        const restore = (node) => {
            const old = displays.get(node);
            if (!old)
                return;
            if (old.value)
                node.style.setProperty('display', old.value, old.priority);
            else
                node.style.removeProperty('display');
            displays.delete(node);
        };
        const update = () => {
            decorateSpecialties();
            const query = input.value.trim().toLowerCase();
            let matches = 0;
            for (const node of items()) {
                const matched = !query || (node.textContent || '').toLowerCase().includes(query);
                if (matched) {
                    if (displays.has(node))
                        restore(node);
                    if (pickerVisible(node))
                        matches++;
                }
                else if (!displays.has(node)) {
                    displays.set(node, { value: node.style.getPropertyValue('display'), priority: node.style.getPropertyPriority('display') });
                    node.style.setProperty('display', 'none', 'important');
                }
            }
            const hidden = !query || matches > 0;
            if (empty.hidden !== hidden)
                empty.hidden = hidden;
        };
        for (const event of ['pointerdown', 'mousedown', 'click'])
            box.addEventListener(event, (e) => e.stopPropagation());
        testButton.addEventListener('click', async () => {
            if (testButton.disabled)
                return;
            const unique = new Map();
            for (const model of pickerModels.values())
                unique.set(generationId(model), model);
            const models = [...unique.values()].filter((model) => model.enabled !== false);
            if (!models.length)
                return;
            testButton.disabled = true;
            let responding = 0;
            try {
                for (const [index, model] of models.entries()) {
                    testButton.textContent = `Testing ${index + 1}/${models.length}`;
                    try {
                        const result = await storageAPI.testModelGeneration(model);
                        const ok = !!result?.success;
                        rememberGeneration(model, ok);
                        if (ok)
                            responding++;
                    }
                    catch {
                        rememberGeneration(model, false);
                    }
                    update();
                }
                testButton.textContent = `${responding}/${models.length} generated`;
            }
            finally {
                testButton.disabled = false;
            }
        });
        input.addEventListener('input', update);
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !input.value)
                return;
            event.stopPropagation();
            if (event.key === 'Escape') {
                event.preventDefault();
                input.value = '';
                update();
            }
            else if (event.key === 'Enter' || event.key === 'ArrowDown') {
                event.preventDefault();
                const first = items().find((node) => pickerVisible(node) && node.getAttribute('aria-disabled') !== 'true' && !node.disabled);
                if (event.key === 'Enter')
                    first?.click();
                else
                    first?.focus();
            }
        });
        pickerSearch = { menu, update, cleanup: () => {
                for (const node of displays.keys())
                    restore(node);
                for (const badge of menu.querySelectorAll('.agy-specialty-badge'))
                    badge.remove();
                for (const dot of menu.querySelectorAll('.agy-generation-dot'))
                    dot.remove();
                for (const fuel of menu.querySelectorAll('.agy-fuel-icon'))
                    fuel.remove();
                for (const meta of menu.querySelectorAll('.agy-picker-meta'))
                    meta.remove();
                for (const icon of menu.querySelectorAll('.agy-picker-icon'))
                    icon.remove();
                if (hidePopoverTimer)
                    clearTimeout(hidePopoverTimer);
                otherUsageBtn?.remove();
                otherUsagePopover?.remove();
                for (const leaf of menu.querySelectorAll('.agy-hide-native-badge'))
                    leaf.classList.remove('agy-hide-native-badge');
                box.remove();
                empty.remove();
            } };
        setTimeout(() => { if (box.isConnected && pickerVisible(menu))
            input.focus(); }, 0);
    }
    function setupInjectionObserver() {
        if (pickerWatchdog)
            return;
        // A watchdog keeps the picker decoration alive when the SPA replaces the
        // menu DOM, when React drops the injected search box, or when the mutation
        // observer stops reacting in an already-open conversation.
        pickerWatchdog = setInterval(() => {
            try {
                // The settings section only needs re-injection when it is missing; the
                // picker needs a cheap liveness check every tick.
                if (!document.getElementById('agy-custom-models-section'))
                    injectCustomModelsSection();
                checkModelPickerSearch();
            }
            catch {
                /* A decoration failure must never break the native model picker. */
            }
        }, 1000);
        // Run each step independently: a settings selector failure must not stop
        // the picker (and vice versa).
        try {
            injectCustomModelsSection();
        }
        catch {
            /* keep going */
        }
        if (!document.body)
            return;
        try {
            checkModelPickerSearch();
        }
        catch {
            /* keep going */
        }
        fleetTimer = setInterval(() => { void refreshFleetQuotas(); }, 30000);
        let pending;
        const observer = new MutationObserver(() => {
            if (pending)
                clearTimeout(pending);
            pending = setTimeout(() => {
                pending = undefined;
                try {
                    injectCustomModelsSection();
                }
                catch {
                    /* keep going */
                }
                try {
                    checkModelPickerSearch();
                }
                catch {
                    /* keep going */
                }
            }, 150);
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['hidden', 'aria-hidden', 'class', 'style', 'data-state'],
        });
        window.addEventListener('pagehide', () => {
            observer.disconnect();
            if (pending)
                clearTimeout(pending);
            if (fleetTimer)
                clearInterval(fleetTimer);
            if (pickerWatchdog)
                clearInterval(pickerWatchdog);
            pickerWatchdog = undefined;
        }, { once: true });
    }
    // --- Network Interceptor for Model Injection --------------------------
    function isSafeToIntercept(url) {
        // Never touch the internal Connect-RPC LanguageServerService channel —
        // those responses are protocol-framed, not plain JSON, and rewriting
        // them corrupts the renderer's RPC client / store hydration.
        if (url.includes('exa.language_server_pb.'))
            return false;
        if (url.includes('/LanguageServerService/'))
            return false;
        return true;
    }
    function isJsonResponse(contentType) {
        return contentType?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
    }
    const customModelsCache = { models: [], ts: 0 };
    function injectMissingCustomModels(parsed, customModels) {
        const key = ['models', 'availableModels', 'available_models'].find((name) => parsed[name] !== undefined) || 'models';
        const collection = parsed[key];
        // Preserve list/protocol shapes we do not own; the proxy handles array catalogs.
        if (collection !== undefined && (!collection || typeof collection !== 'object' || Array.isArray(collection)))
            return false;
        const modelsObj = (collection || {});
        const legacySlug = (model) => 'custom-' + String(model.externalModelName || model.name || '')
            .replace(/^models\//, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
        const usedLabels = new Set(Object.values(modelsObj).map((entry) => entry?.displayName).filter((label) => typeof label === 'string'));
        let changed = false;
        for (const model of customModels) {
            if (model.nativePickerAvailable === false)
                continue;
            const authoritative = typeof model.nativeCatalogId === 'string' && typeof model.nativeModelId === 'string';
            const slug = authoritative ? model.nativeCatalogId : legacySlug(model);
            // Compatibility with older IPC: never guess a shared external alias for effort variants.
            if (!authoritative && customModels.filter((other) => legacySlug(other) === slug).length !== 1)
                continue;
            const placeholder = authoritative ? model.nativeModelId : 'MODEL_PLACEHOLDER_M' +
                (400 + hashCodeStr(String(model.displayName || model.name || 'custom-model').toLowerCase()) % 200);
            const baseLabel = model.displayName || model.name;
            // The proxy is authoritative. Reinjection must not overwrite its capabilities or add a legacy duplicate.
            if (Object.prototype.hasOwnProperty.call(modelsObj, slug) || Object.entries(modelsObj).some(([id, entry]) => id.startsWith('custom-') && entry?.model === placeholder && entry.displayName === baseLabel))
                continue;
            let displayName = baseLabel;
            if (usedLabels.has(displayName) || customModels.filter((entry) => (entry.displayName || entry.name) === baseLabel).length > 1)
                displayName = `${baseLabel} (${String(model.name).replace(/^models\//, '')})`;
            let suffix = 2;
            while (usedLabels.has(displayName))
                displayName = `${baseLabel} (${String(model.name).replace(/^models\//, '')} #${suffix++})`;
            usedLabels.add(displayName);
            modelsObj[slug] = {
                displayName, recommended: true,
                maxTokens: model.nativeContextWindow || model.contextWindow || 1048576,
                maxOutputTokens: model.nativeMaxOutputTokens || model.maxOutputTokens || 4096,
                tokenizerType: 'LLAMA_WITH_SPECIAL', model: placeholder,
                apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', modelProvider: 'MODEL_PROVIDER_GOOGLE',
                ...(authoritative && model.nativeModelExperiments ? { modelExperiments: model.nativeModelExperiments } : {}),
            };
            changed = true;
        }
        if (changed)
            parsed[key] = modelsObj;
        return changed;
    }
    async function getCustomModelsForInjection() {
        if (Date.now() - customModelsCache.ts < 30000)
            return customModelsCache.models;
        try {
            customModelsCache.models = (await storageAPI.getCustomModels()).filter((model) => model.enabled !== false);
            customModelsCache.ts = Date.now();
        }
        catch {
            /* ignore */
        }
        return customModelsCache.models;
    }
    // Intercept XHR to inject custom models into GetAvailableModels responses
    const origXHROpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, async, username, password) {
        this._agy_url = typeof url === 'string' ? url : url.toString();
        this._agy_method = method;
        this._agy_async = async !== false;
        return origXHROpen.call(this, method, url, async !== false, username, password);
    };
    const origXHRSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
        const url = this._agy_url || '';
        if ((url.includes('GetAvailableModels') || url.includes('fetchAvailableModels')) && isSafeToIntercept(url)) {
            // Warm the cache without delaying native XHR events. If it is not ready by
            // DONE, leave the response alone; load/readystatechange ordering must survive.
            if (this._agy_async)
                void getCustomModelsForInjection();
            const origOnReady = this.onreadystatechange;
            this.onreadystatechange = (ev) => {
                if (this.readyState === 4 &&
                    this.status === 200 &&
                    (this.responseType === '' || this.responseType === 'text') &&
                    isJsonResponse(this.getResponseHeader('content-type'))) {
                    const customModels = customModelsCache.models;
                    if (customModels && customModels.length > 0) {
                        try {
                            const responseText = this.responseText;
                            if (responseText && responseText.length > 10) {
                                const parsed = JSON.parse(responseText);
                                if (injectMissingCustomModels(parsed, customModels)) {
                                    // Override only a changed response; keep native event ordering intact.
                                    Object.defineProperty(this, 'responseText', { value: JSON.stringify(parsed), writable: true });
                                    Object.defineProperty(this, 'response', { value: JSON.stringify(parsed), writable: true });
                                }
                            }
                        }
                        catch {
                            /* ignore parse errors */
                        }
                    }
                }
                if (origOnReady)
                    origOnReady.call(this, ev);
            };
        }
        return origXHRSend.call(this, body);
    };
    // Intercept fetch responses for model endpoints
    const origFetch = window.fetch;
    window.fetch = async function (input, init) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const response = await origFetch.call(window, input, init);
        if ((url.includes('GetAvailableModels') || url.includes('fetchAvailableModels')) &&
            isSafeToIntercept(url) &&
            response.ok) {
            if (!isJsonResponse(response.headers.get('content-type'))) {
                return response;
            }
            const customModels = await getCustomModelsForInjection();
            if (customModels && customModels.length > 0) {
                try {
                    const cloned = response.clone();
                    const text = await cloned.text();
                    if (text && text.length > 10) {
                        const parsed = JSON.parse(text);
                        if (!injectMissingCustomModels(parsed, customModels))
                            return response;
                        return new Response(JSON.stringify(parsed), {
                            status: response.status,
                            statusText: response.statusText,
                            headers: response.headers,
                        });
                    }
                }
                catch {
                    /* ignore parse errors */
                }
            }
        }
        return response;
    };
    function hashCodeStr(s) {
        let h = 5381;
        for (let i = 0; i < s.length; i++) {
            h = (h << 5) + h + s.charCodeAt(i);
            h = h & h;
        }
        return Math.abs(h);
    }
    // Start the observer
    setupInjectionObserver();
});
//# sourceMappingURL=customPreload.js.map