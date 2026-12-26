import { sql as dsql, type SQL } from 'drizzle-orm';
import {
  BUDGET_TIME_ZONE,
  round6,
  type UsageSeriesGroup,
  type UsageSeriesQuery,
  type UsageSeriesReport,
  type UsageTotals,
} from '@crewfloor/shared';
import { db } from './db.js';
import { periodWindow } from './period-window.js';

type Row = Record<string, unknown> &
  UsageTotals & { bucket: string | null; key: string | null; label: string | null; level: number };

// GROUPING(bucket, label): a set bit means the row sums over that column.
const CELL = 0;
const PER_BUCKET = 1;
const PER_GROUP = 2;
const ALL = 3;

const groupColumns: Record<UsageSeriesQuery['by'], [SQL, SQL]> = {
  agent: [dsql`r.agent_id::text`, dsql`coalesce(a.name, 'No agent')`],
  model: [dsql`u.model`, dsql`coalesce(nullif(u.model, ''), 'Unknown model')`],
  // runs.provider is fixed at launch, so editing an agent's runtime never moves past runs.
  runtime: [dsql`r.provider`, dsql`r.provider`],
};

/** One row per bucket and group, per group, per bucket and overall; a run counts when it started. */
function usageRows(q: UsageSeriesQuery, from: string, to: string) {
  const [key, label] = groupColumns[q.by];
  return db.execute<Row>(dsql`
    SELECT x.bucket, x.key, x.label, grouping(x.bucket, x.label)::int AS level,
      count(DISTINCT x.run_id)::int AS runs,
      coalesce(sum(x.cost), 0)::float8 AS "costUsd",
      coalesce(sum(x.cost) FILTER (WHERE x.billing = 'estimated'), 0)::float8 AS "estimatedCostUsd",
      coalesce(sum(x.input), 0)::float8 AS "inputTokens",
      coalesce(sum(x.output), 0)::float8 AS "outputTokens",
      coalesce(sum(x.cache_write), 0)::float8 AS "cacheWriteTokens",
      coalesce(sum(x.cache_read), 0)::float8 AS "cacheReadTokens",
      coalesce(sum(x.input + x.output + x.cache_write + x.cache_read), 0)::float8 AS tokens,
      count(*) FILTER (WHERE x.cost IS NULL)::int AS "unpricedRows"
    FROM (SELECT u.run_id, u.billing, coalesce(u.cost_usd, u.provider_cost_usd) AS cost,
        u.input_tokens AS input, u.output_tokens AS output,
        coalesce(u.cache_write_tokens, 0) AS cache_write,
        coalesce(u.cache_read_tokens, 0) AS cache_read,
        to_char(date_trunc(${q.bucket}::text,
          r.created_at AT TIME ZONE ${BUDGET_TIME_ZONE}::text), 'YYYY-MM-DD') AS bucket,
        ${key} AS key, ${label} AS label
      FROM run_usage u JOIN runs r ON r.id = u.run_id LEFT JOIN agents a ON a.id = r.agent_id
      WHERE r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz) x
    GROUP BY GROUPING SETS ((x.bucket, x.key, x.label), (x.key, x.label), (x.bucket), ())`);
}

async function unknownRuns(from: string, to: string) {
  const [row] = await db.execute<{ n: number }>(dsql`
    SELECT count(*)::int AS n FROM runs r
    WHERE r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz
      AND r.status IN ('completed', 'failed', 'cancelled', 'interrupted')
      AND NOT EXISTS (SELECT 1 FROM run_usage u WHERE u.run_id = r.id)`);
  return Number(row?.n ?? 0);
}

const totals = (r: Row): UsageTotals => ({
  runs: r.runs,
  costUsd: round6(r.costUsd),
  estimatedCostUsd: round6(r.estimatedCostUsd),
  inputTokens: r.inputTokens,
  outputTokens: r.outputTokens,
  cacheWriteTokens: r.cacheWriteTokens,
  cacheReadTokens: r.cacheReadTokens,
  tokens: r.tokens,
  unpricedRows: r.unpricedRows,
});

/** The empty grouping set gives one row, also for a period without runs. */
const overall = (rows: Row[]) => totals(rows.find((r) => r.level === ALL)!);

export async function usageSeries(
  q: UsageSeriesQuery,
  now = new Date(),
): Promise<UsageSeriesReport> {
  const w = await periodWindow(q.bucket, q.count, now);
  const [current, before, unknown] = await Promise.all([
    usageRows(q, w.from, w.to),
    usageRows(q, w.previousFrom, w.previousTo),
    unknownRuns(w.from, w.to),
  ]);
  const rows = [...current];
  const seriesOf = (field: 'costUsd' | 'tokens' | 'runs', from: Row[]) => {
    const byBucket = new Map(from.map((r) => [r.bucket, r[field]]));
    return w.buckets.map((b) => round6(byBucket.get(b) ?? 0));
  };
  const both = (from: Row[]) => ({
    costSeries: seriesOf('costUsd', from),
    tokenSeries: seriesOf('tokens', from),
  });
  const perBucket = rows.filter((r) => r.level === PER_BUCKET);
  const groups = rows
    .filter((r) => r.level === PER_GROUP)
    .map((g): UsageSeriesGroup => ({
      key: g.key,
      label: g.label!,
      ...totals(g),
      ...both(rows.filter((r) => r.level === CELL && r.key === g.key && r.label === g.label)),
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens || a.label.localeCompare(b.label));
  return {
    by: q.by,
    bucket: q.bucket,
    from: w.from,
    to: w.to,
    timeZone: BUDGET_TIME_ZONE,
    buckets: w.buckets,
    groups,
    total: { ...overall(rows), ...both(perBucket), runSeries: seriesOf('runs', perBucket) },
    previous: overall([...before]),
    unknownRuns: unknown,
  };
}
