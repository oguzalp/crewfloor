import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { and, desc, eq, lt, sql as dsql } from 'drizzle-orm';
import {
  costUsd,
  priceInputSchema,
  round6,
  usageEntries,
  type AgentEvent,
  type Billing,
  type RunUsageSummary,
  type UsageEntry,
  type UsageGroup,
  type UsageQuery,
  type UsageReport,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import { firstPrice, priceFor } from './model-prices.js';
import { addRunModel } from './my-models.js';
import * as s from './schema.js';

type Run = typeof s.runs.$inferSelect;
type Counters = Pick<
  UsageEntry,
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheWriteTokens'
  | 'cacheWrite1hTokens'
  | 'cacheReadTokens'
  | 'providerCostUsd'
>;

const seedSchema = z.array(priceInputSchema.extend({ source: z.string().url() }));
const seedFile = path.resolve(import.meta.dirname, '../price-book.json');

/** Inserts seed prices that are not there yet; never updates an existing row. */
export async function seedPriceBook(raw?: unknown) {
  const entries = seedSchema.parse(raw ?? JSON.parse(await readFile(seedFile, 'utf8')));
  // #204: a seeded price that starts later never takes over from a price a person set.
  const byHand = await db
    .select({ model: s.priceBook.modelId })
    .from(s.priceBook)
    .where(eq(s.priceBook.origin, 'person'));
  const fresh = entries.filter((e) => !byHand.some((p) => p.model === e.model));
  if (!fresh.length) return;
  await db
    .insert(s.priceBook)
    .values(
      fresh.map(({ model, validFrom, ...r }) => ({
        ...r,
        modelId: model,
        validFrom: new Date(validFrom),
        origin: 'seed' as const,
      })),
    )
    .onConflictDoNothing();
}

export const listPrices = () =>
  db.select().from(s.priceBook).orderBy(s.priceBook.modelId, desc(s.priceBook.validFrom));

/**
 * Adds a price from now on. Cost is frozen against runs.created_at, so a back-dated row would
 * mix prices within one period; a duplicate (model, validFrom) surfaces as a 409.
 */
export async function addPrice(raw: unknown, now = Date.now()) {
  const { model, validFrom, ...rates } = priceInputSchema.parse(raw);
  const from = new Date(validFrom);
  if (from.getTime() < now - 60000)
    throw new Error('A new price must start now or later; past prices are never changed');
  const [row] = await db
    .insert(s.priceBook)
    .values({ ...rates, modelId: model, validFrom: from })
    .returning();
  // A person has decided the price, so no other one waits for an answer.
  await db
    .update(s.workspaceModels)
    .set({ heldPrice: null })
    .where(eq(s.workspaceModels.modelId, model));
  return row;
}

const counters = (e: Counters): Counters => ({
  inputTokens: e.inputTokens,
  outputTokens: e.outputTokens,
  cacheWriteTokens: e.cacheWriteTokens,
  cacheWrite1hTokens: e.cacheWrite1hTokens,
  cacheReadTokens: e.cacheReadTokens,
  providerCostUsd: e.providerCostUsd,
});

/** This run's share of cumulative counters; a lower counter means the provider restarted. */
function share(reported: Counters, baseline: Counters | undefined): Counters {
  if (!baseline) return reported;
  const keys = Object.keys(reported) as (keyof Counters)[];
  if (keys.some((k) => (reported[k] ?? 0) < (baseline[k] ?? 0))) return reported;
  const minus = (k: keyof Counters) =>
    reported[k] === null ? null : round6(reported[k]! - (baseline[k] ?? 0));
  return {
    inputTokens: minus('inputTokens')!,
    outputTokens: minus('outputTokens')!,
    cacheWriteTokens: minus('cacheWriteTokens'),
    cacheWrite1hTokens: minus('cacheWrite1hTokens'),
    cacheReadTokens: minus('cacheReadTokens'),
    providerCostUsd: minus('providerCostUsd'),
  };
}

async function baseline(tx: Tx, run: Run, source: string, model: string) {
  const [row] = await tx
    .select({ reported: s.runUsage.reported })
    .from(s.runUsage)
    .innerJoin(s.runs, eq(s.runs.id, s.runUsage.runId))
    .where(
      and(
        eq(s.runUsage.source, source),
        eq(s.runUsage.model, model),
        lt(s.runs.createdAt, run.createdAt),
      ),
    )
    .orderBy(desc(s.runs.createdAt))
    .limit(1);
  return row?.reported as Counters | undefined;
}

// Frozen at launch in runs.input.connection, so a later connection edit never changes it.
function billingFor(input: unknown): Billing {
  const kind = (input as { connection?: { kind?: string } | null }).connection?.kind;
  return kind === 'anthropic_key' || kind === 'openrouter_key' ? 'api' : 'estimated';
}

/** Records a usage event's cumulative counters; call once per new event, inside ingest(). */
export async function recordUsage(tx: Tx, run: Run, e: AgentEvent) {
  const billing = billingFor(run.input);
  // The OpenRouter loop emits Claude's normalised `modelUsage` shape, so it parses as 'claude'.
  const provider =
    run.provider === 'codex' || run.provider === 'acp' ? run.provider : ('claude' as const);
  for (const entry of usageEntries(provider, e.data)) {
    const source = entry.source ?? run.sessionId ?? '';
    const reported = counters(entry);
    const own = share(reported, source ? await baseline(tx, run, source, entry.model) : undefined);
    const listed = await addRunModel(tx, run, entry);
    const price =
      (await priceFor(tx, entry.priceKey, run.createdAt)) ??
      (listed && (await firstPrice(tx, listed, entry.priceKey, run.createdAt)));
    const row = {
      ...own,
      runId: run.id,
      source,
      model: entry.model,
      reported,
      priceBookId: price?.id ?? null,
      costUsd: price ? costUsd({ ...entry, ...own }, price) : null,
      billing,
      eventId: e.id,
      eventSequence: e.sequence,
      updatedAt: new Date(),
    };
    await tx
      .insert(s.runUsage)
      .values(row)
      .onConflictDoUpdate({
        target: [s.runUsage.runId, s.runUsage.source, s.runUsage.model],
        set: row,
        // Latest cumulative value wins; an older event arriving late never overwrites it.
        setWhere: dsql`${s.runUsage.eventSequence} < excluded.event_sequence`,
      });
  }
}

const sumOrNull = (xs: (number | null)[]) =>
  xs.some((x) => x !== null) ? round6(xs.reduce<number>((a, x) => a + (x ?? 0), 0)) : null;

export async function runUsageSummary(runId: string): Promise<RunUsageSummary> {
  const rows = await db.select().from(s.runUsage).where(eq(s.runUsage.runId, runId));
  return {
    status: rows.length ? 'reported' : 'unknown',
    costUsd: sumOrNull(rows.map((r) => r.costUsd)),
    providerCostUsd: sumOrNull(rows.map((r) => r.providerCostUsd)),
    billing: (rows[0]?.billing as Billing | undefined) ?? null,
    rows,
  };
}

function groupColumns(q: UsageQuery) {
  if (q.groupBy === 'agent') return [dsql`r.agent_id::text`, dsql`coalesce(a.name, 'No agent')`];
  if (q.groupBy === 'model')
    return [dsql`u.model`, dsql`coalesce(nullif(u.model, ''), 'Unknown model')`];
  // runs.provider is fixed at launch, so editing an agent's runtime never moves past runs.
  if (q.groupBy === 'runtime') return [dsql`r.provider`, dsql`r.provider`];
  const day = dsql`to_char(r.created_at AT TIME ZONE ${q.tz}, 'YYYY-MM-DD')`;
  return [day, day];
}

export async function usageReport(q: UsageQuery): Promise<UsageReport> {
  const [keySql, labelSql] = groupColumns(q);
  const from = q.from.toISOString();
  const to = q.to.toISOString();
  const groups = await db.execute(dsql`
    SELECT ${keySql} AS "key", ${labelSql} AS "label",
      count(DISTINCT u.run_id)::int AS "runs",
      sum(u.input_tokens)::float8 AS "inputTokens",
      sum(u.output_tokens)::float8 AS "outputTokens",
      sum(u.cache_write_tokens)::float8 AS "cacheWriteTokens",
      sum(u.cache_read_tokens)::float8 AS "cacheReadTokens",
      coalesce(sum(u.cost_usd), 0)::float8 AS "costUsd",
      coalesce(sum(u.cost_usd) FILTER (WHERE u.billing = 'estimated'), 0)::float8 AS "estimatedCostUsd",
      sum(u.provider_cost_usd)::float8 AS "providerCostUsd",
      count(*) FILTER (WHERE u.price_book_id IS NULL)::int AS "unpricedRows"
    FROM run_usage u JOIN runs r ON r.id = u.run_id LEFT JOIN agents a ON a.id = r.agent_id
    WHERE r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz
    GROUP BY 1, 2 ORDER BY 1`);
  const [unknown] = await db.execute(dsql`
    SELECT count(*)::int AS "n" FROM runs r
    WHERE r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz
      AND r.status IN ('completed', 'failed', 'cancelled', 'interrupted')
      AND NOT EXISTS (SELECT 1 FROM run_usage u WHERE u.run_id = r.id)`);
  const rows = groups as unknown as UsageGroup[];
  if (q.groupBy === 'agent') await addContextCost(rows);
  return {
    groupBy: q.groupBy,
    from,
    to,
    groups: rows,
    unknownRuns: Number(unknown?.n ?? 0),
  };
}

/** Per agent, over its last 20 runs (any date): median first-reply context, cache hit, last config change. */
async function addContextCost(groups: UsageGroup[]) {
  const ids = groups.map((g) => g.key).filter((k): k is string => !!k);
  const rows = ids.length
    ? await db.execute(dsql`
    WITH last AS (
      SELECT r.agent_id::text AS agent, r.created_at, r.input->>'configHash' AS hash,
        (r.input->>'baselineContextTokens')::float8 AS baseline,
        row_number() OVER (PARTITION BY r.agent_id ORDER BY r.created_at DESC) AS n,
        lag(r.input->>'configHash') OVER (PARTITION BY r.agent_id ORDER BY r.created_at) AS before,
        (SELECT sum(coalesce(u.input_tokens,0) + coalesce(u.cache_write_tokens,0) + coalesce(u.cache_read_tokens,0))
           FROM run_usage u WHERE u.run_id = r.id) AS total,
        (SELECT sum(coalesce(u.cache_read_tokens,0)) FROM run_usage u WHERE u.run_id = r.id) AS read
      FROM runs r WHERE r.agent_id::text IN (${dsql.join(
        ids.map((i) => dsql`${i}`),
        dsql`, `,
      )}))
    SELECT agent,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY baseline) FILTER (WHERE n <= 20) AS "median",
      sum(read) FILTER (WHERE n <= 20) / nullif(sum(total) FILTER (WHERE n <= 20), 0) AS "ratio",
      max(created_at) FILTER (WHERE hash IS NOT NULL AND before IS NOT NULL AND hash <> before) AS "changed"
    FROM last GROUP BY agent`)
    : [];
  const byAgent = new Map(rows.map((r) => [String(r.agent), r]));
  for (const g of groups) {
    const r = g.key ? byAgent.get(g.key) : undefined;
    g.baselineContextTokensMedian = r?.median == null ? null : Math.round(Number(r.median));
    g.cacheHitRatio = r?.ratio == null ? null : Number(r.ratio);
    g.configChangedAt = r?.changed ? new Date(r.changed as string).toISOString() : null;
  }
}
