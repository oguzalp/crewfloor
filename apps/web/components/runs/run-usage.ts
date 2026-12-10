import type { RunUsageSummary } from '@crewfloor/shared';

/** The run_usage columns the run detail shows (drizzle row from GET /runs/:id `usage.rows`). */
interface UsageRow {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number | null;
  cacheWrite1hTokens: number | null;
  cacheReadTokens: number | null;
  costUsd: number | null;
  providerCostUsd: number | null;
}

export interface UsageLine {
  model: string;
  input: string;
  output: string;
  cacheRead: string;
  cacheWrite5m: string;
  cacheWrite1h: string;
  cost: string;
  /** Provider estimate, only when it differs from the recorded cost. */
  estimate: string | null;
}

const tokens = (x: number | null) => (x === null ? '—' : x.toLocaleString('en-US'));
// Sub-cent runs are common, so cost keeps four decimals instead of the usual cents.
const cost = (x: number) => `$${x.toFixed(4)}`;

/** The estimate is worth showing only when it is not the recorded figure (numeric(14,6)). */
export function differingEstimate(recorded: number | null, estimate: number | null) {
  if (estimate === null) return null;
  return recorded === null || Math.abs(recorded - estimate) > 1e-6 ? cost(estimate) : null;
}

/** 1-hour cache writes are a subset of cacheWriteTokens; the rest are 5-minute writes. */
export function usageLine(row: UsageRow): UsageLine {
  const write = row.cacheWriteTokens;
  return {
    model: row.model || 'Unknown model',
    input: tokens(row.inputTokens),
    output: tokens(row.outputTokens),
    cacheRead: tokens(row.cacheReadTokens),
    cacheWrite5m: tokens(write === null ? null : write - (row.cacheWrite1hTokens ?? 0)),
    cacheWrite1h: tokens(row.cacheWrite1hTokens),
    cost: row.costUsd === null ? 'Unpriced' : cost(row.costUsd),
    estimate: differingEstimate(row.costUsd, row.providerCostUsd),
  };
}

/** null when the run reported no usage. */
export const usageLines = (usage: RunUsageSummary | undefined) =>
  usage?.status === 'reported' ? usage.rows.map((r) => usageLine(r as unknown as UsageRow)) : null;
