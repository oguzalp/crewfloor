import { z } from 'zod';

/** One model's token counters as the provider reported them (cumulative), normalised. */
export interface UsageEntry {
  /** Provider session/thread id the counters belong to; `null` lets the caller supply it. */
  source: string | null;
  model: string;
  /** Model id used for the price lookup (Claude's canonical id when it reports one). */
  priceKey: string;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number | null;
  /** Part of cacheWriteTokens written with a 1-hour lifetime; null when the provider does not say. */
  cacheWrite1hTokens: number | null;
  cacheReadTokens: number | null;
  providerCostUsd: number | null;
}
export interface Price {
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cacheWriteUsdPerMTok: number;
  cacheWrite1hUsdPerMTok: number;
  cacheReadUsdPerMTok: number;
}

// numeric(12,6) holds at most 6 integer digits.
const rate = z.number().nonnegative('Rates cannot be negative').max(1000000);
/** A price-book row as the UI adds it; an empty source is stored as 'manual'. */
export const priceInputSchema = z.object({
  model: z.string().trim().min(1).max(200),
  validFrom: z.string().datetime({ offset: true }),
  inputUsdPerMTok: rate,
  outputUsdPerMTok: rate,
  cacheWriteUsdPerMTok: rate,
  cacheWrite1hUsdPerMTok: rate,
  cacheReadUsdPerMTok: rate,
  source: z
    .union([z.string().url(), z.literal('')])
    .default('')
    .transform((x) => x || 'manual'),
});

const count = z.number().int().nonnegative();
const claudeUsage = z.object({
  modelUsage: z.record(
    z.string(),
    z.object({
      inputTokens: count,
      outputTokens: count,
      cacheReadInputTokens: count.default(0),
      cacheCreationInputTokens: count.default(0),
      cacheCreationEphemeral1hInputTokens: count.optional(),
      costUSD: z.number().nonnegative().optional(),
      canonicalModel: z.string().min(1).optional(),
    }),
  ),
});
const codexUsage = z.object({
  total: z.object({ inputTokens: count, cachedInputTokens: count.default(0), outputTokens: count }),
  threadId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
});

// #114: the ACP adapter's own shape: one session's counters, summed over its prompt turns.
const acpUsage = z.object({
  acp: z.object({
    sessionId: z.string().min(1),
    model: z.string(),
    inputTokens: count,
    outputTokens: count,
    cacheReadTokens: count.nullable(),
    cacheWriteTokens: count.nullable(),
    costUsd: z.number().nonnegative().nullable(),
  }),
});

/**
 * Claude: one entry per `modelUsage` key; top-level `usage` covers the main loop only and is
 * ignored. Codex: `total` counts cached tokens inside input, so they are subtracted.
 */
export function usageEntries(provider: 'claude' | 'codex' | 'acp', data: unknown): UsageEntry[] {
  if (provider === 'acp') {
    const parsed = acpUsage.safeParse(data);
    if (!parsed.success) return [];
    const u = parsed.data.acp;
    return [
      {
        source: u.sessionId,
        model: u.model,
        priceKey: u.model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        cacheWriteTokens: u.cacheWriteTokens,
        cacheWrite1hTokens: null,
        cacheReadTokens: u.cacheReadTokens,
        providerCostUsd: u.costUsd,
      },
    ];
  }
  if (provider === 'claude') {
    const parsed = claudeUsage.safeParse(data);
    if (!parsed.success) return [];
    return Object.entries(parsed.data.modelUsage).map(([model, u]) => ({
      source: null,
      model,
      priceKey: u.canonicalModel ?? model,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      cacheWriteTokens: u.cacheCreationInputTokens,
      cacheWrite1hTokens:
        u.cacheCreationEphemeral1hInputTokens === undefined
          ? null
          : Math.min(u.cacheCreationEphemeral1hInputTokens, u.cacheCreationInputTokens),
      cacheReadTokens: u.cacheReadInputTokens,
      providerCostUsd: u.costUSD ?? null,
    }));
  }
  const parsed = codexUsage.safeParse(data);
  if (!parsed.success) return [];
  const { total, threadId, model = '' } = parsed.data;
  return [
    {
      source: threadId ?? null,
      model,
      priceKey: model,
      inputTokens: Math.max(0, total.inputTokens - total.cachedInputTokens),
      outputTokens: total.outputTokens,
      cacheWriteTokens: null,
      cacheWrite1hTokens: null,
      cacheReadTokens: total.cachedInputTokens,
      providerCostUsd: null,
    },
  ];
}

export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Cache writes the provider does not mark as 1-hour are priced at the 5-minute rate. */
export function costUsd(entry: UsageEntry, price: Price) {
  const write1h = entry.cacheWrite1hTokens ?? 0;
  return round6(
    (entry.inputTokens * price.inputUsdPerMTok +
      entry.outputTokens * price.outputUsdPerMTok +
      ((entry.cacheWriteTokens ?? 0) - write1h) * price.cacheWriteUsdPerMTok +
      write1h * price.cacheWrite1hUsdPerMTok +
      (entry.cacheReadTokens ?? 0) * price.cacheReadUsdPerMTok) /
      1e6,
  );
}

export const DAY = 86400000;
// shortcut: a bare date is UTC midnight, not midnight in `tz`; take tz into account if users ask.
export const instant = z
  .union([z.string().date(), z.string().datetime({ offset: true })], {
    error: 'Use an ISO date or datetime',
  })
  .transform((x) => new Date(x));
const timeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');
export const usageQuerySchema = z
  .object({
    groupBy: z.enum(['agent', 'model', 'runtime', 'day']).default('day'),
    from: instant.optional(),
    to: instant.optional(),
    tz: timeZone.default('UTC'),
  })
  .transform(({ from, to = new Date(), ...rest }) => ({
    ...rest,
    to,
    from: from ?? new Date(to.getTime() - 30 * DAY),
  }))
  .refine((q) => q.from <= q.to, 'from must not be after to')
  .refine((q) => q.to.getTime() - q.from.getTime() <= 366 * DAY, 'The range is at most 366 days');
export type UsageQuery = z.infer<typeof usageQuerySchema>;

export interface UsageGroup {
  key: string | null;
  label: string;
  runs: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number | null;
  cacheReadTokens: number | null;
  costUsd: number;
  estimatedCostUsd: number;
  providerCostUsd: number | null;
  unpricedRows: number;
  /** Agent groups only: measured over the agent's last 20 runs; null before any run reported. */
  baselineContextTokensMedian?: number | null;
  cacheHitRatio?: number | null;
  /** Start of the latest run whose config hash differs from the run before it. */
  configChangedAt?: string | null;
}
export interface UsageReport {
  groupBy: UsageQuery['groupBy'];
  from: string;
  to: string;
  groups: UsageGroup[];
  unknownRuns: number;
}
export type Billing = 'api' | 'estimated';
export interface RunUsageSummary {
  status: 'reported' | 'unknown';
  costUsd: number | null;
  providerCostUsd: number | null;
  billing: Billing | null;
  rows: Record<string, unknown>[];
}
