import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildQuotaIndicator,
  modelQuotaLevel,
  modelQuotaMarkersFromProbe,
  normalizeFraction,
  normalizeNativeGroups,
  normalizeReset,
  readModelQuotaMarkers,
  readNativeQuota,
  resetNativeQuotaCache,
  windowsFromBuckets,
  windowsFromSnapshot,
} from '../nativeQuota';

const now = Date.parse('2026-10-27T12:00:00.000Z');
const resetIso = '2026-10-27T13:00:00.000Z';

beforeEach(() => resetNativeQuotaCache());

describe('quota normalization', () => {
  it('keeps only real available fractions', () => {
    expect(normalizeFraction(0.42)).toBe(0.42);
    expect(normalizeFraction(0)).toBe(0);
    expect(normalizeFraction(1)).toBe(1);
    expect(normalizeFraction('0.5')).toBe(0.5);
    expect(normalizeFraction(1.2)).toBeUndefined();
    expect(normalizeFraction(-0.1)).toBeUndefined();
    expect(normalizeFraction(Number.NaN)).toBeUndefined();
    expect(normalizeFraction(undefined)).toBeUndefined();
  });

  it('accepts renderer seconds and rejects stale or absurd resets', () => {
    expect(normalizeReset(now / 1000 + 60, now)).toBe(now + 60_000);
    expect(normalizeReset(now + 60_000, now)).toBe(now + 60_000);
    expect(normalizeReset(now / 1000 - 3600, now)).toBeUndefined();
    expect(normalizeReset(now + 500 * 86_400_000, now)).toBeUndefined();
    expect(normalizeReset(undefined, now)).toBeUndefined();
  });

  it('matches 5-hour and weekly windows without treating a model name as one', () => {
    const windows = windowsFromBuckets([
      { id: '5h', remaining: 0.8 },
      { id: 'weekly', remaining: 0.3 },
      { id: 'GPT-5 High', remaining: 0.9 },
    ]);
    expect(windows).toEqual({ fiveHour: { remaining: 0.8 }, weekly: { remaining: 0.3 } });
    expect(windowsFromBuckets([{ id: 'quota', remaining: 0.5 }])).toBeUndefined();
  });

  it('uses the most constrained duplicate window', () => {
    const windows = windowsFromBuckets([
      { id: '5h', remaining: 0.8 },
      { id: '5h', remaining: 0.2 },
      { window: 'five hour', remaining: 0.6 },
    ]);
    expect(windows?.fiveHour?.remaining).toBe(0.2);
  });
});

describe('native model markers', () => {
  it('marks only low or genuinely exhausted model quotas', () => {
    expect(modelQuotaLevel({ remainingFraction: 0.19, reset: now / 1000 + 60 }, now)).toBe('low');
    expect(modelQuotaLevel({ remainingFraction: 0.2, reset: now / 1000 + 60 }, now)).toBeUndefined();
    expect(modelQuotaLevel({ remainingFraction: 0, reset: now / 1000 + 60 }, now)).toBe('empty');
    expect(modelQuotaLevel({ remainingFraction: 0, reset: now / 1000 - 60 }, now)).toBeUndefined();
    expect(modelQuotaLevel({ remainingFraction: 0 }, now)).toBeUndefined();
    expect(modelQuotaLevel({ remainingFraction: 1, reset: now / 1000 + 60 }, now)).toBeUndefined();
    expect(modelQuotaLevel({ remainingFraction: 1.5 }, now)).toBeUndefined();
  });

  it('keeps labels and rejects malformed probes', () => {
    expect(
      modelQuotaMarkersFromProbe(
        {
          ok: true,
          models: [
            { label: 'Gemini 4 Argon (Medium)', remainingFraction: 0, reset: now / 1000 + 60 },
            { label: 'Gemini 3.8 Flash (Medium)', remainingFraction: 1, reset: now / 1000 + 60 },
            { label: 'Google: Gemma 4 (free)', remainingFraction: 0 },
            { label: '', remainingFraction: 0, reset: now / 1000 + 60 },
            { label: 'Broken', remainingFraction: 'nope' },
          ],
        },
        now,
      ),
    ).toEqual([{ label: 'Gemini 4 Argon (Medium)', level: 'empty' }]);
    expect(modelQuotaMarkersFromProbe({ ok: false, models: [] }, now)).toBeUndefined();
    expect(modelQuotaMarkersFromProbe({ ok: true, models: 'nope' }, now)).toBeUndefined();
  });

  it('reports probe failure separately from an all-available list', async () => {
    await expect(
      readModelQuotaMarkers({ isDestroyed: () => true, executeJavaScript: vi.fn() }),
    ).resolves.toBeUndefined();
    await expect(
      readModelQuotaMarkers({
        executeJavaScript: vi.fn(async () => {
          throw new Error('boom');
        }),
      }),
    ).resolves.toBeUndefined();
    await expect(
      readModelQuotaMarkers({ executeJavaScript: vi.fn(async () => ({ ok: true, models: [] })) }),
    ).resolves.toEqual([]);
  });

  it('applies thresholds in the main process to raw renderer values', async () => {
    const reset = Math.floor(Date.now() / 1000) + 60;
    const contents = {
      executeJavaScript: vi.fn(async () => ({
        ok: true,
        models: [{ label: 'Gemini 4 Argon (High)', remainingFraction: 0, reset }],
      })),
    };
    await expect(readModelQuotaMarkers(contents)).resolves.toEqual([
      { label: 'Gemini 4 Argon (High)', level: 'empty' },
    ]);
  });
});

describe('native probe interpretation', () => {
  const groups = [
    {
      name: 'Gemini',
      buckets: [
        { id: '5h', window: '5h', remaining: 0.75, reset: now / 1000 + 3600 },
        { id: 'weekly', window: 'weekly', remaining: 0.5 },
      ],
    },
    {
      name: 'Claude',
      buckets: [{ id: 'weekly', window: 'weekly', remaining: 0.1 }],
    },
  ];

  it('selects the group that matches the open model family', () => {
    const gemini = normalizeNativeGroups(groups, 'Gemini 3 Pro', now);
    expect(gemini?.fiveHour?.remaining).toBe(0.75);
    expect(gemini?.fiveHour?.resetAt).toBe(now + 3_600_000);
    expect(gemini?.weekly?.remaining).toBe(0.5);
    expect(gemini?.measuredAt).toBe(now);
    const claude = normalizeNativeGroups(groups, 'Claude Sonnet 4.5', now);
    expect(claude?.weekly?.remaining).toBe(0.1);
    expect(claude?.fiveHour).toBeUndefined();
  });

  it('returns nothing instead of defaulting to a full quota', () => {
    expect(normalizeNativeGroups([], undefined, now)).toBeUndefined();
    expect(normalizeNativeGroups([{ name: 'Gemini', buckets: [] }], 'Gemini 3 Pro', now)).toBeUndefined();
    expect(
      normalizeNativeGroups([{ name: 'Gemini', buckets: [{ id: 'quota', remaining: 4 }] }], 'Gemini 3 Pro', now),
    ).toBeUndefined();
  });

  it('never borrows another model family quota but accepts unlabelled groups', () => {
    expect(normalizeNativeGroups([groups[1]], 'Gemini 3 Pro', now)).toBeUndefined();
    const unlabelled = normalizeNativeGroups(
      [{ name: 'Models', buckets: [{ id: 'weekly', window: 'weekly', remaining: 0.4 }] }],
      'Gemini 3 Pro',
      now,
    );
    expect(unlabelled?.weekly?.remaining).toBe(0.4);
  });
});

describe('stored pool snapshots', () => {
  it('reads grouped buckets, converts ISO resets and filters by family', () => {
    const windows = windowsFromSnapshot(
      {
        accountId: 'a',
        checkedAt: now,
        buckets: [],
        groups: [
          { name: 'Gemini', buckets: [{ id: '5h', remainingFraction: 0.9, resetTime: resetIso }] },
          {
            name: 'Claude',
            buckets: [
              { id: '5h', remainingFraction: 0.2, resetTime: resetIso },
              { id: 'weekly', remainingFraction: 0.6, resetTime: resetIso },
            ],
          },
        ],
      },
      'Claude Sonnet 4.5',
      now,
    );
    expect(windows).toEqual({
      fiveHour: { remaining: 0.2, resetAt: Date.parse(resetIso) },
      weekly: { remaining: 0.6, resetAt: Date.parse(resetIso) },
    });
  });

  it('falls back to flat buckets when the snapshot has no groups', () => {
    const windows = windowsFromSnapshot(
      { accountId: 'a', checkedAt: now, buckets: [{ id: 'weekly', remainingFraction: 0.4 }] },
      'Gemini 3 Pro',
      now,
    );
    expect(windows).toEqual({ fiveHour: undefined, weekly: { remaining: 0.4, resetAt: undefined } });
  });

  it('does not attribute another family snapshot to the open model', () => {
    const snapshot = {
      accountId: 'a',
      checkedAt: now,
      buckets: [],
      groups: [{ name: 'Claude', buckets: [{ id: 'weekly', remainingFraction: 0.2 }] }],
    };
    expect(windowsFromSnapshot(snapshot, 'Gemini 3 Pro', now)).toBeUndefined();
    expect(windowsFromSnapshot(snapshot).weekly?.remaining).toBe(0.2);
  });
});

describe('quota indicators', () => {
  const contents = (result: unknown, id = 1) => ({
    id,
    executeJavaScript: vi.fn(async () => result),
  });
  const nativeGroups = [
    {
      name: 'Gemini',
      buckets: [
        { id: '5h', window: '5h', remaining: 0.6 },
        { id: 'weekly', window: 'weekly', remaining: 0.3 },
      ],
    },
  ];

  it('returns the native windows for the signed-in window', async () => {
    const indicator = await buildQuotaIndicator({
      modelName: 'Gemini 3 Pro',
      models: [],
      contents: contents({ ok: true, groups: nativeGroups }),
    });
    expect(indicator).toMatchObject({ kind: 'native', fiveHour: { remaining: 0.6 }, weekly: { remaining: 0.3 } });
  });

  it('marks configured external models as not consuming the quota', async () => {
    const indicator = await buildQuotaIndicator({
      modelName: 'GPT-5',
      models: [
        {
          name: 'models/openai-gpt-5',
          provider: 'openai',
          apiUrl: 'https://api.openai.com/v1/chat/completions',
          externalModelName: 'gpt-5',
          displayName: 'GPT-5',
        },
      ],
      contents: contents({ ok: true, groups: nativeGroups }),
    });
    expect(indicator.kind).toBe('external');
  });

  it('lists pooled accounts without summing their capacity', async () => {
    const indicator = await buildQuotaIndicator({
      modelName: 'Claude Sonnet 4.5',
      models: [
        {
          name: 'models/google-cloudcode-claude',
          provider: 'google-cloudcode',
          apiUrl: 'https://daily-cloudcode-pa.googleapis.com',
          externalModelName: 'claude-sonnet-4-5',
          displayName: 'Claude Sonnet 4.5',
          googleAccounts: [
            { id: 'account-a', label: 'uno@example.com' },
            { id: 'account-b', email: 'dos@example.com' },
          ],
        },
      ],
      contents: contents({ ok: false, reason: 'no-client' }),
    });
    expect(indicator).toMatchObject({
      kind: 'pool',
      accounts: [
        { id: 'account-a', label: 'uno@example.com', stale: true, status: 'no-measurement' },
        { id: 'account-b', label: 'dos@example.com', stale: true, status: 'no-measurement' },
      ],
    });
    if (indicator.kind !== 'pool') throw new Error('expected a pool indicator');
    expect(indicator.fiveHour).toBeUndefined();
    expect(indicator.weekly).toBeUndefined();
  });

  it('reports missing clients and sessions without inventing values', async () => {
    await expect(
      buildQuotaIndicator({
        modelName: 'Gemini 3 Pro',
        models: [],
        contents: contents({ ok: false, reason: 'no-client' }, 2),
      }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'no-client' });
    await expect(
      buildQuotaIndicator({
        modelName: 'Gemini 3 Pro',
        models: [],
        contents: contents({ ok: false, reason: 'no-session' }, 3),
      }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'no-session' });
    await expect(
      buildQuotaIndicator({ modelName: 'Gemini 3 Pro', models: [], contents: contents({ ok: true, groups: [] }, 4) }),
    ).resolves.toEqual({ kind: 'unavailable', reason: 'no-measurement' });
  });

  it('caches a successful probe per window and model family', async () => {
    const fake = contents({ ok: true, groups: nativeGroups }, 9);
    await readNativeQuota(fake, 'Gemini 3 Pro');
    await readNativeQuota(fake, 'Gemini 3 Pro');
    expect(fake.executeJavaScript).toHaveBeenCalledTimes(1);
    await readNativeQuota(fake, 'Claude Sonnet 4.5');
    expect(fake.executeJavaScript).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent probes and never leaks a rejected script', async () => {
    const fake = {
      id: 10,
      executeJavaScript: vi.fn(async () => {
        throw new Error('renderer gone');
      }),
    };
    const [first, second] = await Promise.all([
      readNativeQuota(fake, 'Gemini 3 Pro'),
      readNativeQuota(fake, 'Gemini 3 Pro'),
    ]);
    expect(fake.executeJavaScript).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ reason: 'call-failed' });
    expect(second).toEqual(first);
  });
});
