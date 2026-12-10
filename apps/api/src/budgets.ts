import { randomUUID } from 'node:crypto';
import { and, eq, sql as dsql } from 'drizzle-orm';
import {
  active,
  budgetPolicySchema,
  budgetVerdict,
  round6,
  type AgentEvent,
} from '@crewfloor/shared';
import type { Tx } from './db.js';
import { enqueueStatus } from './task-sources.js';
import * as s from './schema.js';
import { applicableBudgets, type Applicable, type BudgetRow, type Run } from './budget-queries.js';

/** The agent's per-run cap, else the policy default (decision 3). */
async function runCap(tx: Tx, agentId: string | null) {
  if (agentId) {
    const [agent] = await tx
      .select({ cap: s.agents.runCapUsd })
      .from(s.agents)
      .where(eq(s.agents.id, agentId));
    if (agent && agent.cap !== null) return agent.cap;
  }
  const [row] = await tx.select().from(s.settings).where(eq(s.settings.key, 'budget'));
  return budgetPolicySchema.parse(row?.value ?? {}).defaultRunCapUsd;
}

async function budgetAllowed(tx: Tx, runId: string) {
  const rows = await tx
    .select({ id: s.approvals.id })
    .from(s.approvals)
    .where(
      and(
        eq(s.approvals.runId, runId),
        eq(s.approvals.decision, 'allow'),
        dsql`${s.approvals.request}->>'kind' = 'budget'`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** A deterministic source id makes the event idempotent under worker retries. */
async function budgetEvent(
  tx: Tx,
  type: Extract<AgentEvent['type'], `budget_${string}`>,
  runId: string,
  sourceId: string,
  sequence: number,
  data: Record<string, unknown>,
) {
  await tx
    .insert(s.events)
    .values({ id: randomUUID(), runId, sourceId, sequence, type, data })
    .onConflictDoNothing();
}

type BudgetRef = Pick<
  BudgetRow,
  'id' | 'scope' | 'scopeId' | 'period' | 'limitUsd' | 'warnPct' | 'periodStart'
>;
const budgetData = (b: BudgetRef, committedUsd: number, capUsd: number) => ({
  budgetId: b.id,
  scope: b.scope,
  scopeId: b.scopeId,
  period: b.period,
  limitUsd: b.limitUsd,
  committedUsd,
  capUsd,
});

/** At most one warning per budget and period, written once committed spend reaches warn_pct. */
async function warnIfCrossed(
  tx: Tx,
  b: BudgetRef,
  committedUsd: number,
  capUsd: number,
  runId: string,
) {
  if (budgetVerdict(committedUsd, 0, b.limitUsd, b.warnPct) === 'ok') return;
  const key = `budget:${b.id}:${new Date(b.periodStart).toISOString()}:warning`;
  await budgetEvent(tx, 'budget_warning', runId, key, 0, budgetData(b, committedUsd, capUsd));
}

export type Reservation =
  { ok: true; cap: number } | { ok: false; cap: number; budget: Applicable };

/**
 * Reserves the run's cap against every budget that applies. Call inside dispatch's transaction:
 * its advisory lock makes dispatch the only, serialized writer of reservations.
 */
export async function reserve(tx: Tx, run: Run, now: Date): Promise<Reservation> {
  const cap = await runCap(tx, run.agentId);
  const budgets = await applicableBudgets(tx, run, now);
  const override = await budgetAllowed(tx, run.id);
  const blocked = budgets.find(
    (b) => budgetVerdict(b.committedUsd, cap, b.limitUsd, b.warnPct) === 'block',
  );
  if (blocked && !override) return { ok: false, cap, budget: blocked };
  if (budgets.length)
    await tx
      .insert(s.budgetReservations)
      .values(
        budgets.map((b) => ({
          budgetId: b.id,
          runId: run.id,
          periodStart: new Date(b.periodStart),
          capUsd: cap,
          amountUsd: cap,
          state: 'held',
          override,
        })),
      )
      .onConflictDoNothing();
  for (const b of budgets) await warnIfCrossed(tx, b, round6(b.committedUsd + cap), cap, run.id);
  return { ok: true, cap };
}

/**
 * Keeps a queued run waiting on a budget: task blocked, one approval, one budget_stopped event.
 * A run already marked is left alone, so every tick after the first changes nothing.
 */
export async function blockRun(tx: Tx, run: Run, budget: Applicable, cap: number) {
  if (run.reason === 'budget') return;
  await tx
    .update(s.runs)
    .set({ reason: 'budget', updatedAt: new Date() })
    .where(eq(s.runs.id, run.id));
  if (run.taskId) {
    const changed = await tx
      .update(s.tasks)
      .set({ status: 'blocked' })
      .where(and(eq(s.tasks.id, run.taskId), dsql`${s.tasks.status} NOT IN ('done', 'blocked')`))
      .returning({ id: s.tasks.id });
    if (changed.length) await enqueueStatus(tx, run.taskId, 'blocked');
  }
  const data = budgetData(budget, budget.committedUsd, cap);
  await tx.insert(s.approvals).values({
    id: randomUUID(),
    runId: run.id,
    request: { kind: 'budget', title: `Budget limit reached: ${budget.label}`, ...data },
  });
  await budgetEvent(tx, 'budget_stopped', run.id, `budget:run:${run.id}`, 0, data);
}

/** A launched run must not wait on its budget approval any more; ingest would park it otherwise. */
export async function expireBudgetApprovals(tx: Tx, runId: string) {
  await tx
    .update(s.approvals)
    .set({ decision: 'expired', resolvedAt: new Date() })
    .where(
      and(
        eq(s.approvals.runId, runId),
        dsql`${s.approvals.decision} IS NULL`,
        dsql`${s.approvals.request}->>'kind' = 'budget'`,
      ),
    );
}

/** Recorded cost so far; `exact` is false while any row (or the whole run) has no cost. */
async function runActual(tx: Tx, runId: string) {
  const [row] = await tx.execute<{ rows: number; missing: number; known: number | null }>(dsql`
    SELECT count(*)::int AS rows,
      count(*) FILTER (WHERE coalesce(cost_usd, provider_cost_usd) IS NULL)::int AS missing,
      sum(coalesce(cost_usd, provider_cost_usd))::float8 AS known
    FROM run_usage WHERE run_id = ${runId}::uuid`);
  return { known: row?.known ?? 0, exact: !!row && row.rows > 0 && row.missing === 0 };
}

/**
 * Moves the run's reservations to what it cost. Active: max(cap, cost). Terminal with a known
 * cost: the cost. Terminal with unknown usage: the cap stays (decision 4), never 0.
 */
export async function settleRun(tx: Tx, runId: string, isTerminal: boolean) {
  const { known, exact } = await runActual(tx, runId);
  const state = !isTerminal ? 'held' : exact ? 'settled' : 'unknown';
  const r = s.budgetReservations;
  const touched = await tx
    .update(r)
    .set({
      amountUsd: state === 'settled' ? known : dsql`greatest(${r.capUsd}, ${known}::numeric)`,
      state,
      updatedAt: new Date(),
    })
    .where(eq(r.runId, runId))
    .returning({ budgetId: r.budgetId, periodStart: r.periodStart, capUsd: r.capUsd });
  for (const t of touched) {
    const [b] = await tx.execute<BudgetRef & { committedUsd: number }>(dsql`
      SELECT b.id, b.scope, b.scope_id AS "scopeId", b.period, b.limit_usd::float8 AS "limitUsd",
        b.warn_pct AS "warnPct", ${t.periodStart.toISOString()} AS "periodStart",
        coalesce(sum(r.amount_usd), 0)::float8 AS "committedUsd"
      FROM budgets b LEFT JOIN budget_reservations r
        ON r.budget_id = b.id AND r.period_start = ${t.periodStart.toISOString()}::timestamptz
      WHERE b.id = ${t.budgetId}::uuid GROUP BY b.id`);
    if (b) await warnIfCrossed(tx, b, round6(b.committedUsd), t.capUsd, runId);
  }
}

/** The cap the run was launched with; NULL for runs launched before budgets existed. */
async function launchedCap(tx: Tx, runId: string) {
  const [row] = await tx.execute<{ cap: number | null }>(dsql`
    SELECT (payload->>'budgetCapUsd')::float8 AS cap FROM commands
    WHERE run_id = ${runId}::uuid AND type = 'launch' ORDER BY created_at LIMIT 1`);
  return row?.cap ?? null;
}

/**
 * Stops an active Codex run whose recorded cost reached its cap. Claude reports usage only with
 * its final result, so a cancel there would mislabel a finished run; it stops itself (#39b).
 */
export async function stopIfOverCap(tx: Tx, run: Run) {
  if (run.provider !== 'codex' || !active(run.status) || run.reason) return;
  const cap = await launchedCap(tx, run.id);
  if (cap === null) return;
  // Unpriced rows only add to the cost, so the known part reaching the cap is enough to stop.
  const { known } = await runActual(tx, run.id);
  if (known < cap) return;
  await tx
    .update(s.runs)
    .set({ reason: 'budget', updatedAt: new Date() })
    .where(eq(s.runs.id, run.id));
  await tx
    .insert(s.commands)
    .values({ runId: run.id, type: 'cancel', payload: { runId: run.id, reason: 'budget' } });
  await budgetEvent(tx, 'budget_stopped', run.id, `budget:run:${run.id}`, 1, {
    runId: run.id,
    capUsd: cap,
    actualUsd: round6(known),
  });
}
