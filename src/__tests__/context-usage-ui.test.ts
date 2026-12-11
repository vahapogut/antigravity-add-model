import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const preload = ts.transpileModule(readFileSync(resolve('src/contextUsagePreload.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const idA = 'aaaaaaaa-1111-2222-3333-444444444444';
const idB = 'bbbbbbbb-1111-2222-3333-444444444444';
const composer = '<div data-testid="agent-input-box"><textarea></textarea><button data-testid="model-selector-trigger">Exact model</button></div>';
const unavailableQuota = { kind: 'unavailable', reason: 'no-measurement' };
const windows: JSDOM[] = [];
const settle = () => new Promise<void>((done) => setImmediate(done));
afterEach(() => {
  for (const dom of windows.splice(0)) {
    dom.window.dispatchEvent(new dom.window.Event('pagehide'));
    dom.window.close();
  }
});
async function fixture(html = composer, route = `/c/${idA}`, quota: unknown = unavailableQuota) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url: `https://app.example${route}`, runScripts: 'outside-only', pretendToBeVisual: true,
  });
  windows.push(dom);
  await new Promise<void>((done) => dom.window.addEventListener('DOMContentLoaded', () => done(), { once: true }));
  const requests: { payload: any; resolve: (value: any) => void }[] = [];
  const quotaCalls: { modelName?: string }[] = [];
  const invoke = vi.fn((channel: string, payload?: unknown) => {
    if (channel === 'storage:get-custom-models') return Promise.resolve([]);
    if (channel === 'storage:get-quota-indicator') {
      quotaCalls.push(payload as { modelName?: string });
      return Promise.resolve(quota);
    }
    if (channel === 'storage:get-chat-context-usage') return new Promise((resolve) => requests.push({ payload, resolve }));
    throw new Error(`Unexpected IPC ${channel}`);
  });
  Object.assign(dom.getInternalVMContext(), {
    exports: {}, require: (name: string) => {
      if (name !== 'electron') throw new Error(`Sandbox dependency ${name}`);
      return { ipcRenderer: { invoke } };
    },
  });
  runInContext(preload, dom.getInternalVMContext());
  dom.window.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await settle();
  return {
    dom, requests, invoke, quotaCalls,
    ring: () => dom.window.document.querySelector<HTMLButtonElement>('[data-agy-context-ring]')!,
    five: () => dom.window.document.querySelector<HTMLButtonElement>('[data-agy-quota-ring][data-window="fiveHour"]'),
    weekly: () => dom.window.document.querySelector<HTMLButtonElement>('[data-agy-quota-ring][data-window="weekly"]'),
    tooltip: () => dom.window.document.querySelector<HTMLElement>('[data-agy-quota-tooltip]'),
  };
}
describe('reactive context ring', () => {
  it('mounts after native renderer hydration and identifies estimates honestly', async () => {
    const f = await fixture('');
    expect(f.ring()).toBeNull();
    f.dom.window.document.body.innerHTML = composer;
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.requests[0].resolve({ conversationId: idA, source: 'estimated', currentTokens: 1234, maxTokens: 85000, limitSource: 'configured' });
    await settle();
    expect(f.ring().getAttribute('aria-label')).toContain('Estimación del transcript visible: ~1,234 tokens');
    expect(f.ring().getAttribute('aria-label')).toContain('85,000 de límite de contexto (configurado)');
    expect(f.ring().getAttribute('aria-label')).toContain('el uso real puede ser mayor');
    expect(f.ring().title).toBe('');
    expect(f.ring().textContent).toBe('1');
  });

  it('shows the real measured context percentage from native token metadata', async () => {
    const f = await fixture();
    f.requests[0].resolve({
      conversationId: idA,
      source: 'measured',
      currentTokens: 420000,
      maxTokens: 1000000,
      promptTokens: 390000,
      cachedTokens: 30000,
      outputTokens: 2100,
      thinkingTokens: 800,
      measuredAt: Date.now() - 60_000,
    });
    await settle();
    expect(f.ring().textContent).toBe('42');
    expect(f.ring().getAttribute('aria-label')).toContain('Contexto medido: 420,000 tokens usados (42 %)');
    f.ring().dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    const tooltip = f.tooltip()!;
    expect(tooltip.textContent).toContain('42 % usado · 420,000 de 1,000,000 tokens');
    expect(tooltip.textContent).toContain('Medido desde la base local');
    expect(tooltip.textContent).toContain('Entrada 390,000');
    expect(tooltip.textContent).toContain('Caché 30,000');
    expect(tooltip.textContent).toContain('Salida 2,100');
    expect(tooltip.textContent).toContain('Razonamiento 800');
  });

  it('discards an old chat response and immediately requests the queued new chat', async () => {
    const f = await fixture();
    expect(f.requests).toHaveLength(1);
    f.dom.window.history.pushState({}, '', `/c/${idB}`);
    f.dom.window.dispatchEvent(new f.dom.window.PopStateEvent('popstate'));
    expect(f.requests).toHaveLength(1);
    f.requests[0].resolve({ conversationId: idA, source: 'estimated', currentTokens: 110000 });
    await settle();
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1].payload.conversationId).toBe(idB);
    expect(f.ring().getAttribute('aria-label')).not.toContain('110,000');
    f.requests[1].resolve({ conversationId: idB, source: 'estimated', currentTokens: 200 });
    await settle();
    expect(f.ring().getAttribute('aria-label')).toContain('~200 tokens');
    expect(f.ring().textContent).toBe('0');
  });

  it('rejects an old model limit when switching models during a request', async () => {
    const f = await fixture();
    f.dom.window.document.querySelector('[data-testid="model-selector-trigger"]')!.textContent = 'Different model';
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    f.requests[0].resolve({ conversationId: idA, source: 'estimated', currentTokens: 500, maxTokens: 999999 });
    await settle();
    expect(f.requests[1].payload.modelName).toBe('Different model');
    expect(f.ring().getAttribute('aria-label')).not.toContain('999,999');
    f.requests[1].resolve({ conversationId: idA, source: 'estimated', currentTokens: 500, maxTokens: 42000, limitSource: 'configured' });
    await settle();
    expect(f.ring().getAttribute('aria-label')).toContain('42,000');
  });

  it('never treats arbitrary React UUIDs or last-used storage as the open conversation', async () => {
    const f = await fixture(composer, '/');
    const box = f.dom.window.document.querySelector('[data-testid="agent-input-box"]') as any;
    box.__reactFiberFixture = { memoizedProps: { toolId: idA, item: { id: idB } } };
    f.dom.window.localStorage.setItem(`antigravity-multi-conversation-layout-v3-${idA}`, idA);
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    await settle();
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0].payload.conversationId).toBeUndefined();
    expect(f.ring().getAttribute('aria-label')).toContain('No se pudo identificar la conversación abierta');
    f.requests[0].resolve({ conversationId: '', source: 'unavailable' });
    await settle();
    // The focus refresh was queued behind the initial request.
    f.requests.at(-1)!.resolve({ conversationId: '', source: 'unavailable' });
    await settle();
    f.ring().click();
    expect(f.requests.at(-1)!.payload).toMatchObject({ modelName: 'Exact model', discoverLimit: true });
    expect(f.requests.every((request) => request.payload.conversationId === undefined)).toBe(true);
  });

  it('uses named native composer conversation properties in multiple panes', async () => {
    const f = await fixture(composer + composer, '/');
    const boxes = [...f.dom.window.document.querySelectorAll('[data-testid="agent-input-box"]')] as any[];
    boxes[0].__reactFiberFixture = { memoizedProps: { conversationId: idA } };
    boxes[1].__reactFiberFixture = { memoizedProps: { cascadeId: idB } };
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    f.requests[0].resolve({ conversationId: '', source: 'unavailable' });
    f.requests[1].resolve({ conversationId: '', source: 'unavailable' });
    await settle();
    expect(f.requests.slice(2).map((request) => request.payload.conversationId)).toEqual([idA, idB]);
    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    expect(f.dom.window.document.querySelector('[data-agy-context-ring]')).toBeNull();
  });

  it('locates the actual 2.23 Lexical composer and its sibling model toolbar after hydration', async () => {
    const f = await fixture('');
    f.dom.window.document.body.innerHTML = '<main><section><div class="relative w-full">' +
      '<div role="combobox" contenteditable="true" aria-label="Message input" data-lexical-editor="true"></div></div>' +
      '<div class="toolbar"><button data-testid="model-selector-trigger" aria-label="Select model, current: Exact model">' +
      '<span>Exact model</span></button></div></section></main>';
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0].payload).toMatchObject({ conversationId: idA, modelName: 'Exact model' });
    expect(f.ring().previousElementSibling?.getAttribute('data-testid')).toBe('model-selector-trigger');
    expect(f.ring().style.flex).toBe('0 0 auto');
  });

  it('creates one inline ring when native 2.23 marks both the editor and model toolbar no-focus-agent-input', async () => {
    const native = '<main><div class="no-focus-agent-input"><div data-testid="agent-input-box">' +
      '<div class="relative w-full"><div role="combobox" contenteditable="true" aria-label="Message input" data-lexical-editor="true"></div></div>' +
      '<div class="min-w-0 no-focus-agent-input"><div class="min-w-0">' +
      '<button data-testid="model-selector-trigger" aria-label="Select model, current: Exact model" class="flex"><span>Exact model</span></button>' +
      '</div></div></div></div></main>';
    const f = await fixture(native);
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0].payload.conversationId).toBe(idA);
    expect(f.dom.window.document.querySelectorAll('[data-agy-context-ring]')).toHaveLength(1);
    expect(f.ring().parentElement?.hasAttribute('data-agy-context-toolbar')).toBe(true);
    expect(f.dom.window.getComputedStyle(f.ring().parentElement!).display).toBe('inline-flex');
    expect(f.dom.window.getComputedStyle(f.ring().parentElement!).alignItems).toBe('center');
    const input = f.dom.window.document.querySelector('[role="combobox"]') as any;
    input.__reactFiberFixture = { memoizedProps: { conversationId: idB } };
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    f.requests[0].resolve({ conversationId: idA, source: 'estimated', currentTokens: 100 });
    await settle();
    expect(f.requests.at(-1)!.payload.conversationId).toBe(idB);
    expect(f.dom.window.document.querySelectorAll('[data-agy-context-ring]')).toHaveLength(1);
  });

  it('does not resurrect an old ring after a composer hides and remounts while IPC is pending', async () => {
    const f = await fixture();
    const box = f.dom.window.document.querySelector<HTMLElement>('[data-testid="agent-input-box"]')!;
    box.hidden = true;
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    expect(f.ring()).toBeNull();
    box.hidden = false;
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));
    expect(f.requests).toHaveLength(2);
    f.requests[1].resolve({ conversationId: idA, source: 'estimated', currentTokens: 200 });
    await settle();
    f.requests[0].resolve({ conversationId: idA, source: 'estimated', currentTokens: 90000 });
    await settle();
    expect(f.dom.window.document.querySelectorAll('[data-agy-context-ring]')).toHaveLength(1);
    expect(f.ring().getAttribute('aria-label')).toContain('~200 tokens');
    expect(f.ring().getAttribute('aria-label')).not.toContain('90,000');
  });

  it('renders context, 5-hour and weekly spheres together', async () => {
    const reset = Date.now() + 3_600_000;
    const f = await fixture(composer, `/c/${idA}`, {
      kind: 'native',
      fiveHour: { remaining: 0.72, resetAt: reset },
      weekly: { remaining: 0.4, resetAt: reset + 86_400_000 },
      measuredAt: Date.now(),
    });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.requests[0].resolve({
      conversationId: idA,
      source: 'estimated',
      currentTokens: 1234,
      maxTokens: 85000,
      limitSource: 'configured',
    });
    await settle();
    expect(f.ring().textContent).toBe('1');
    expect(f.five()!.textContent).toBe('5');
    expect(f.weekly()!.textContent).toBe('W');
    expect(f.ring().nextElementSibling).toBe(f.five());
    expect(f.five()!.nextElementSibling).toBe(f.weekly());
    expect(f.weekly()!.nextElementSibling).toBeNull();
    expect(f.five()!.dataset.state).toBe('native');
    expect(f.five()!.dataset.tone).toBe('ok');
    expect(f.five()!.getAttribute('aria-label')).toContain('72 % restante');
    expect(f.five()!.querySelector('svg')).not.toBeNull();
    expect(f.weekly()!.dataset.tone).toBe('ok');
    // Glyphs keep the same text color; only the progress arc is toned.
    expect(f.ring().querySelector('text')!.getAttribute('fill')).toBe('currentColor');
    expect(f.five()!.querySelector('text')!.getAttribute('fill')).toBe('currentColor');
    expect(f.weekly()!.querySelector('text')!.getAttribute('fill')).toBe('currentColor');
    expect(f.five()!.querySelectorAll('circle')[1]!.getAttribute('stroke')).toBe('#10b981');
    expect(f.quotaCalls).toEqual([{ modelName: 'Exact model' }]);
  });

  it('opens the same unified tooltip from all three spheres', async () => {
    const f = await fixture(composer, `/c/${idA}`, {
      kind: 'native',
      fiveHour: { remaining: 0.05 },
      weekly: { remaining: 0.5, resetAt: Date.now() + 7_200_000 },
      measuredAt: Date.now() - 120_000,
    });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.requests[0].resolve({
      conversationId: idA,
      source: 'measured',
      currentTokens: 32000,
      maxTokens: 128000,
      limitSource: 'configured',
      promptTokens: 31000,
      cachedTokens: 1000,
      outputTokens: 420,
      thinkingTokens: 120,
      measuredAt: Date.now() - 60_000,
    });
    await settle();
    expect(f.tooltip()).toBeNull();
    const cards: string[] = [];
    for (const sphere of [f.ring(), f.five()!, f.weekly()!]) {
      sphere.dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
      const tooltip = f.tooltip()!;
      expect(tooltip.hidden).toBe(false);
      expect(tooltip.parentElement).toBe(f.dom.window.document.body);
      cards.push((tooltip.textContent || '').replace(/\s+/g, ' ').trim());
      sphere.dispatchEvent(new f.dom.window.MouseEvent('mouseleave'));
    }
    expect(new Set(cards).size).toBe(1);
    const text = cards[0];
    expect(text).toContain('Exact model');
    expect(text).toContain('25 % usado · 32,000 de 128,000 tokens');
    expect(text).toContain('Medido desde la base local');
    expect(text).toContain('Entrada 31,000');
    expect(text).toContain('Consumo restante de cada ventana');
    expect(text).toContain('5 h');
    expect(text).toContain('Semanal');
    expect(text).toContain('50 % restante');
    expect(text).toContain('Sin hora de reseteo');
    expect(text).toContain('Actualizado hace 2 min');
    f.five()!.dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    expect(f.tooltip()!.querySelector('.agy-quota-fill[data-tone="critical"]')).not.toBeNull();
    f.ring().dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    f.dom.window.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(f.tooltip()!.hidden).toBe(true);
  });

  it('attributes pooled Google accounts without inventing aggregate capacity', async () => {
    const f = await fixture(composer, `/c/${idA}`, {
      kind: 'pool',
      fiveHour: { remaining: 0.25 },
      weekly: { remaining: 0.8 },
      accounts: [
        { id: 'a', label: 'uno@example.com', fiveHour: { remaining: 0.25 }, weekly: { remaining: 0.8 }, stale: false, status: 'ready' },
        { id: 'b', label: 'dos@example.com', stale: true, status: 'no-measurement' },
      ],
      measuredAt: Date.now(),
    });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    expect(f.five()!.dataset.state).toBe('pool');
    f.five()!.dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    const tooltip = f.tooltip()!;
    expect(tooltip.textContent).toContain('Pool · 2 cuentas');
    expect(tooltip.textContent).toContain('uno@example.com');
    expect(tooltip.textContent).toContain('80 %');
    expect(tooltip.textContent).toContain('dos@example.com');
    expect(tooltip.textContent).toContain('Sin medición reciente');
  });

  it('disables the Gemini windows for external models instead of showing them as own quota', async () => {
    const f = await fixture(composer, `/c/${idA}`, { kind: 'external' });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    expect(f.five()!.dataset.state).toBe('external');
    expect(f.five()!.dataset.tone).toBe('none');
    expect(f.five()!.getAttribute('aria-label')).toContain('modelo externo');
    f.five()!.click();
    const tooltip = f.tooltip()!;
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.querySelector('.agy-quota-title')!.textContent).toBe('Exact model');
    expect(tooltip.textContent).toContain('Modelo externo');
    expect(tooltip.textContent).toContain('no consume la cuota de Gemini');
    expect(tooltip.textContent).not.toContain('Uso y cuota de Antigravity');
    const rows = tooltip.querySelectorAll('.agy-quota-row[data-disabled="true"]');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.textContent).toContain('No aplica');
      expect(row.querySelector('.agy-quota-fill')!.getAttribute('data-tone')).toBe('none');
    }
    expect(f.dom.window.localStorage.getItem('agy_quota_display_mode')).toBeNull();
  });

  it('reports a missing bucket as unknown instead of a fabricated 100 %', async () => {
    const f = await fixture(composer, `/c/${idA}`, { kind: 'native', weekly: { remaining: 0.5 } });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    expect(f.five()!.dataset.tone).toBe('none');
    expect(f.five()!.getAttribute('aria-label')).toContain('sin datos');
    expect(f.weekly()!.dataset.tone).toBe('ok');
    f.five()!.dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    expect(f.tooltip()!.textContent).toContain('—');
    expect(f.tooltip()!.textContent).not.toContain('100 %');
  });

  it('explains an unavailable quota in Spanish', async () => {
    const f = await fixture();
    await vi.waitFor(() => expect(f.quotaCalls).toHaveLength(1));
    await settle();
    expect(f.five()!.dataset.state).toBe('unavailable');
    expect(f.five()!.dataset.tone).toBe('none');
    f.five()!.dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    expect(f.tooltip()!.textContent).toContain('Sin medición reciente. Abre el panel de modelos');
  });

  it('removes the three spheres and tooltip when the page unloads', async () => {
    const f = await fixture(composer, `/c/${idA}`, { kind: 'native', fiveHour: { remaining: 0.5 } });
    await vi.waitFor(() => expect(f.five()).not.toBeNull());
    f.ring().dispatchEvent(new f.dom.window.MouseEvent('mouseenter'));
    expect(f.tooltip()).not.toBeNull();
    f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
    expect(f.dom.window.document.querySelector('[data-agy-context-ring]')).toBeNull();
    expect(f.dom.window.document.querySelectorAll('[data-agy-quota-ring]')).toHaveLength(0);
    expect(f.dom.window.document.querySelector('[data-agy-quota-tooltip]')).toBeNull();
  });
});

