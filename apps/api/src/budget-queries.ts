import { sql as dsql, type SQL } from 'drizzle-orm';
import {
  BUDGET_TIME_ZONE,
  budgetVerdict,
  round6,
  type BudgetScope,
  type BudgetSummary,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import type * as s from './schema.js';

export type Run = typeof s.runs.$inferSelect;
export type BudgetRow = Omit<BudgetSummary, 'state' | 'uncountedUsd'>;
export type Applicable = BudgetRow & { committedUsd: number };

const zone = dsql`${BUDGET_TIME_ZONE}::text`;
const label = dsql`CASE b.scope
  WHEN 'agent' THEN (SELECT name FROM agents WHERE id = b.scope_id)
  WHEN 'department' THEN (SELECT name FROM departments WHERE id = b.scope_id)
  WHEN 'project' THEN (SELECT name FROM projects WHERE id = b.scope_id)
  ELSE 'Workspace' END`;

/**
 * Budgets matching `where`, with their current period (in BUDGET_TIME_ZONE) and what counts in it.
 * Rows whose target no longer exists are left out.
 */
async function budgetRows(tx: Tx | typeof db, where: SQL, now: Date): Promise<BudgetRow[]> {
  const local = dsql`${now.toISOString()}::timestamptz AT TIME ZONE ${zone}`;
  const rows = await tx.execute<BudgetRow>(dsql`
    SELECT b.id, b.scope, b.scope_id AS "scopeId", b.period, b.limit_usd::float8 AS "limitUsd",
      b.warn_pct AS "warnPct", p.period_start AS "periodStart", p.period_end AS "periodEnd", l.label,
      coalesce(sum(r.amount_usd) FILTER (WHERE r.state = 'settled'), 0)::float8 AS "spentUsd",
      coalesce(sum(r.amount_usd) FILTER (WHERE r.state <> 'settled'), 0)::float8 AS "heldUsd",
      count(r.id) FILTER (WHERE r.state = 'unknown')::int AS "unknownRuns"
    FROM budgets b
    CROSS JOIN LATERAL (SELECT date_trunc(b.period, ${local}) AS start) t
    CROSS JOIN LATERAL (SELECT t.start AT TIME ZONE ${zone} AS period_start,
      (t.start + ('1 ' || b.period)::interval) AT TIME ZONE ${zone} AS period_end) p
    CROSS JOIN LATERAL (SELECT ${label} AS label) l
    LEFT JOIN budget_reservations r ON r.budget_id = b.id AND r.period_start = p.period_start
    WHERE (${where}) AND l.label IS NOT NULL
    GROUP BY b.id, p.period_start, p.period_end, l.label
    ORDER BY array_position(ARRAY['agent','department','project','workspace'], b.scope), l.label,
      array_position(ARRAY['day','week','month'], b.period)`);
  return rows.map((r) => ({
    ...r,
    periodStart: new Date(r.periodStart).toISOString(),
    periodEnd: new Date(r.periodEnd).toISOString(),
  }));
}

const stateOf = (b: BudgetRow): BudgetSummary['state'] => {
  const committed = round6(b.spentUsd + b.heldUsd);
  if (committed >= b.limitUsd) return 'blocked';
  return budgetVerdict(committed, 0, b.limitUsd, b.warnPct) === 'ok' ? 'ok' : 'warn';
};

/**
 * Recorded cost, per budget added during its current period, of runs it holds no reservation for
 * because they started before it existed. Older budgets counted every run of the period.
 */
async function uncountedUsd(budgets: BudgetRow[]) {
  if (!budgets.length) return new Map<string, number>();
  const periods = JSON.stringify(
    budgets.map((b) => ({ id: b.id, start: b.periodStart, end: b.periodEnd })),
  );
  const rows = await db.execute<{ id: string; usd: number }>(dsql`
    SELECT b.id, sum(coalesce(u.cost_usd, u.provider_cost_usd))::float8 AS usd
    FROM jsonb_to_recordset(${periods}::text::jsonb) AS p(id uuid, start timestamptz, "end" timestamptz)
    JOIN budgets b ON b.id = p.id AND b.created_at > p.start
    JOIN runs r ON r.created_at >= p.start AND r.created_at < least(p."end", b.created_at)
    LEFT JOIN agents a ON a.id = r.agent_id
    JOIN run_usage u ON u.run_id = r.id
    WHERE (b.scope = 'workspace' OR (b.scope = 'agent' AND r.agent_id = b.scope_id)
        OR (b.scope = 'department' AND a.department_id = b.scope_id)
        OR (b.scope = 'project' AND r.project_id = b.scope_id))
      AND NOT EXISTS (SELECT 1 FROM budget_reservations x WHERE x.budget_id = b.id AND x.run_id = r.id)
    GROUP BY b.id`);
  return new Map(rows.map((r) => [r.id, round6(r.usd ?? 0)]));
}

export async function listBudgets(now = new Date()): Promise<BudgetSummary[]> {
  const budgets = await budgetRows(db, dsql`true`, now);
  const uncounted = await uncountedUsd(budgets);
  return budgets.map((b) => ({
    ...b,
    state: stateOf(b),
    uncountedUsd: uncounted.get(b.id) ?? 0,
  }));
}

export async function budgetLabel(tx: Tx, scope: BudgetScope, scopeId: string | null) {
  const [row] = await tx.execute<{ label: string | null }>(
    dsql`SELECT ${label} AS label FROM (SELECT ${scope}::text AS scope, ${scopeId}::uuid AS scope_id) b`,
  );
  return row?.label ?? null;
}

/** Agent, department, project and workspace budgets that apply to the run. */
export async function applicableBudgets(tx: Tx, run: Run, now: Date): Promise<Applicable[]> {
  const where = dsql`(b.scope = 'agent' AND b.scope_id = ${run.agentId}::uuid)
    OR (b.scope = 'department' AND b.scope_id = (SELECT department_id FROM agents WHERE id = ${run.agentId}::uuid))
    OR (b.scope = 'project' AND b.scope_id = ${run.projectId}::uuid)
    OR b.scope = 'workspace'`;
  return (await budgetRows(tx, where, now)).map((b) => ({
    ...b,
    committedUsd: round6(b.spentUsd + b.heldUsd),
  }));
}
