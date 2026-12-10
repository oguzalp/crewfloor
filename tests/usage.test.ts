import { describe, it, expect } from 'vitest';
import { currentPriceIds } from '../apps/web/components/settings/price-book';
import {
  costUsd,
  permissionDefaultsSchema,
  permissionsFor,
  priceInputSchema,
  runtimeDefaults,
  usageEntries,
  usageQuerySchema,
  type UsageEntry,
} from '../packages/shared/src/index';

const modelUsage = {
  'claude-sonnet-5-5-20261008': {
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadInputTokens: 20000,
    cacheCreationInputTokens: 3000,
    costUSD: 0.0195,
    canonicalModel: 'claude-sonnet-5-5',
    contextWindow: 1000000,
  },
  'claude-haiku-5-5': {
    inputTokens: 10,
    outputTokens: 2,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  },
};

describe('usageEntries', () => {
  it('reads one entry per Claude modelUsage key and ignores top-level usage', () => {
    const entries = usageEntries('claude', { input_tokens: 999, costUsd: 0.02, modelUsage });
    expect(entries).toEqual([
      {
        source: null,
        model: 'claude-sonnet-5-5-20261008',
        priceKey: 'claude-sonnet-5-5',
        inputTokens: 1000,
        outputTokens: 500,
        cacheWriteTokens: 3000,
        cacheWrite1hTokens: null,
        cacheReadTokens: 20000,
        providerCostUsd: 0.0195,
      },
      expect.objectContaining({
        model: 'claude-haiku-5-5',
        priceKey: 'claude-haiku-5-5',
        providerCostUsd: null,
      }),
    ]);
  });

  it('reads the 1-hour cache-write share per model, capped at its cache writes', () => {
    const tiered = (written: number, oneHour?: number) =>
      usageEntries('claude', {
        modelUsage: {
          m: {
            inputTokens: 0,
            outputTokens: 0,
            cacheCreationInputTokens: written,
            cacheCreationEphemeral1hInputTokens: oneHour,
          },
        },
      })[0]?.cacheWrite1hTokens;
    expect(tiered(9516, 9516)).toBe(9516);
    expect(tiered(100, 40)).toBe(40);
    expect(tiered(100, 500)).toBe(100);
    expect(tiered(100)).toBeNull();
  });

  it('gives no entries for a Claude result without modelUsage', () => {
    expect(usageEntries('claude', { modelUsage: {} })).toEqual([]);
    expect(usageEntries('claude', { input_tokens: 12, cache_read_input_tokens: 4 })).toEqual([]);
    expect(usageEntries('claude', {})).toEqual([]);
  });

  it('subtracts cached tokens from Codex input', () => {
    const data = {
      total: {
        inputTokens: 300,
        cachedInputTokens: 140,
        outputTokens: 30,
        reasoningOutputTokens: 12,
      },
      threadId: 'root',
      model: 'gpt-6.2-sol',
    };
    expect(usageEntries('codex', data)).toEqual([
      {
        source: 'root',
        model: 'gpt-6.2-sol',
        priceKey: 'gpt-6.2-sol',
        inputTokens: 160,
        outputTokens: 30,
        cacheWriteTokens: null,
        cacheWrite1hTokens: null,
        cacheReadTokens: 140,
        providerCostUsd: null,
      },
    ]);
    expect(usageEntries('codex', { total: data.total })[0]).toMatchObject({
      source: null,
      model: '',
    });
  });

  it('rejects garbage', () => {
    for (const data of [
      null,
      'x',
      { total: { inputTokens: -1, outputTokens: 1 } },
      { modelUsage: { m: { inputTokens: 'a' } } },
    ])
      for (const provider of ['claude', 'codex'] as const)
        expect(usageEntries(provider, data)).toEqual([]);
  });
});

describe('costUsd', () => {
  const price = {
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    cacheWriteUsdPerMTok: 2.5,
    cacheWrite1hUsdPerMTok: 4,
    cacheReadUsdPerMTok: 0.1,
  };
  const entry = (x: Partial<UsageEntry>): UsageEntry => ({
    source: null,
    model: 'm',
    priceKey: 'm',
    inputTokens: 0,
    outputTokens: 0,
    cacheWriteTokens: null,
    cacheWrite1hTokens: null,
    cacheReadTokens: null,
    providerCostUsd: null,
    ...x,
  });
  it('prices each counter per million tokens', () => {
    // (1000*2 + 500*10 + 3000*2.5 + 20000*0.1) / 1e6
    expect(
      costUsd(
        entry({
          inputTokens: 1000,
          outputTokens: 500,
          cacheWriteTokens: 3000,
          cacheReadTokens: 20000,
        }),
        price,
      ),
    ).toBe(0.0165);
  });
  it('prices 1-hour cache writes at the 1-hour rate and the rest at the 5-minute rate', () => {
    // (600*2.5 + 400*4) / 1e6
    expect(costUsd(entry({ cacheWriteTokens: 1000, cacheWrite1hTokens: 400 }), price)).toBe(0.0031);
    expect(costUsd(entry({ cacheWriteTokens: 1000, cacheWrite1hTokens: null }), price)).toBe(
      0.0025,
    );
  });
  it('treats a missing cache-write count as zero and rounds to 6 decimals', () => {
    expect(costUsd(entry({ inputTokens: 1, cacheReadTokens: 1 }), price)).toBe(0.000002);
    expect(
      costUsd(entry({ inputTokens: 1, outputTokens: 1 }), { ...price, inputUsdPerMTok: 0.1234567 }),
    ).toBe(0.00001);
  });
});

describe('usageQuerySchema', () => {
  it('defaults to the last 30 days by day in UTC', () => {
    const q = usageQuerySchema.parse({});
    expect(q).toMatchObject({ groupBy: 'day', tz: 'UTC' });
    expect(q.to.getTime() - q.from.getTime()).toBe(30 * 86400000);
    expect(Math.abs(q.to.getTime() - Date.now())).toBeLessThan(5000);
  });
  it('accepts dates, datetimes and IANA zones', () => {
    const q = usageQuerySchema.parse({
      groupBy: 'runtime',
      from: '2026-11-01',
      to: '2026-11-24T10:00:00+03:00',
      tz: 'Europe/Istanbul',
    });
    expect(q.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(q.to.toISOString()).toBe('2026-11-24T07:00:00.000Z');
  });
  it.each([
    [{ groupBy: 'project' }],
    [{ from: '2026-11-24', to: '2026-11-01' }],
    [{ from: '2025-01-01', to: '2026-11-01' }],
    [{ tz: 'Mars/Olympus' }],
    [{ from: 'yesterday' }],
  ])('rejects %j', (query) => {
    expect(usageQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('priceInputSchema', () => {
  const ok = {
    model: ' gpt-6.2-sol ',
    validFrom: '2030-01-01T00:00:00+02:00',
    inputUsdPerMTok: 1.25,
    outputUsdPerMTok: 10,
    cacheWriteUsdPerMTok: 0,
    cacheWrite1hUsdPerMTok: 0,
    cacheReadUsdPerMTok: 0.125,
  };
  it('trims the model and stores an empty source as manual', () => {
    expect(priceInputSchema.parse(ok)).toMatchObject({ model: 'gpt-6.2-sol', source: 'manual' });
    expect(priceInputSchema.parse({ ...ok, source: '' }).source).toBe('manual');
    expect(priceInputSchema.parse({ ...ok, source: 'https://x.test/p' }).source).toBe(
      'https://x.test/p',
    );
  });
  it.each([
    ['a negative rate', { inputUsdPerMTok: -1 }],
    ['a non-numeric rate', { outputUsdPerMTok: '3' }],
    ['a NaN rate', { outputUsdPerMTok: NaN }],
    ['a rate over the column limit', { cacheReadUsdPerMTok: 1000001 }],
    ['a missing 1-hour cache-write rate', { cacheWrite1hUsdPerMTok: undefined }],
    ['an empty model', { model: '  ' }],
    ['a datetime without offset', { validFrom: '2030-01-01T00:00:00' }],
    ['a non-URL source', { source: 'somewhere' }],
  ])('rejects %s', (_name, patch) => {
    expect(priceInputSchema.safeParse({ ...ok, ...patch }).success).toBe(false);
  });
});

describe('permission defaults', () => {
  const codex = { ...runtimeDefaults.codex.permissions, bash: 'allow' as const };
  it('accepts a partial map and rejects unknown runtimes or levels', () => {
    expect(permissionDefaultsSchema.parse({})).toEqual({});
    expect(permissionDefaultsSchema.parse({ codex })).toEqual({ codex });
    expect(permissionDefaultsSchema.safeParse({ cursor: codex }).success).toBe(false);
    expect(permissionDefaultsSchema.safeParse({ codex: { ...codex, bash: 'yes' } }).success).toBe(
      false,
    );
    expect(permissionDefaultsSchema.safeParse({ codex: { ...codex, extra: 'ask' } }).success).toBe(
      false,
    );
  });
  it('falls back to the built-in defaults', () => {
    expect(permissionsFor('codex', { codex })).toEqual(codex);
    expect(permissionsFor('claude', { codex })).toBe(runtimeDefaults.claude.permissions);
    expect(permissionsFor('openrouter')).toBe(runtimeDefaults.openrouter.permissions);
  });
});

describe('currentPriceIds', () => {
  const row = (id: string, modelId: string, validFrom: string) => ({
    id,
    modelId,
    validFrom,
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 1,
    cacheWriteUsdPerMTok: 1,
    cacheWrite1hUsdPerMTok: 1,
    cacheReadUsdPerMTok: 1,
    source: 'manual',
  });
  it('marks the newest started row per model, skipping future rows', () => {
    const now = Date.parse('2030-06-01T00:00:00Z');
    const rows = [
      row('a3', 'a', '2031-01-01T00:00:00Z'),
      row('a2', 'a', '2030-01-01T00:00:00Z'),
      row('a1', 'a', '2029-01-01T00:00:00Z'),
      row('b1', 'b', '2031-01-01T00:00:00Z'),
    ];
    expect([...currentPriceIds(rows, now)]).toEqual(['a2']);
  });
});
