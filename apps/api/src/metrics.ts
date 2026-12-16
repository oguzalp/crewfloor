import { sql as dsql } from 'drizzle-orm';
import {
  BUDGET_TIME_ZONE,
  METRIC_RUN_IDS,
  round6,
  type AgentMetrics,
  type AgentMetricsDay,
  type AgentMetricsQuery,
  type AgentMetricsReport,
  type Metric,
} from '@crewfloor/shared';
import { db } from './db.js';

// shortcut: every number links to at most METRIC_RUN_IDS runs (newest first); page them if the UI needs all.
const limit = dsql.raw(String(METRIC_RUN_IDS));
const ids = (expr: string) => dsql.raw(`(array_agg(${expr}))[1:${METRIC_RUN_IDS}]`);
const step = (run: string) => dsql.raw(`${run}.input->>'stepId'`);
const instanceOf = (run: string) => dsql.raw(`${run}.input->>'workflowInstanceId'`);

type Row = Record<string, unknown> & { agentId: string };
const byAgent = <T extends Row>(rows: T[]) => new Map(rows.map((r) => [r.agentId, r]));
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const metric = (value: number | null, runIds: unknown = []): Metric => ({
  value,
  runIds: (runIds as string[] | null) ?? [],
});

/** Terminal runs per agent, status and day; a run counts on the day it was created. */
function runRows(from: string, to: string) {
  return db.execute<{
    agentId: string;
    status: string;
    day: string;
    n: number;
    ids: string[];
  }>(dsql`
    SELECT r.agent_id::text AS "agentId", r.status,
      to_char(r.created_at AT TIME ZONE ${BUDGET_TIME_ZONE}::text, 'YYYY-MM-DD') AS day,
      count(*)::int AS n, ${ids('r.id::text ORDER BY r.created_at DESC')} AS ids
    FROM runs r
    WHERE r.agent_id IS NOT NULL AND r.status IN ('completed', 'failed', 'interrupted')
      AND r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz
    GROUP BY 1, 2, 3 ORDER BY 3`);
}

/**
 * Verdicts per judged agent. The judged run is the nearest earlier run of another step in the same
 * instance, so a retried review still judges the author, not the failed review attempt.
 */
function verdictRows(from: string, to: string) {
  return db.execute<Row>(dsql`
    WITH judged AS (
      SELECT v.id, v.created_at, v.verdict, j.agent_id,
        v.verdict = 'fail' AND coalesce(st.transition #>> '{on_verdict,fail,back}',
          st.transition #>> '{on_outcome,failed,back}') IS NOT NULL AS returned
      FROM runs v
      LEFT JOIN workflow_steps st ON st.id::text = ${step('v')}
      CROSS JOIN LATERAL (SELECT p.agent_id FROM runs p
        WHERE ${instanceOf('p')} = ${instanceOf('v')} AND ${step('p')} IS DISTINCT FROM ${step('v')}
          AND p.created_at < v.created_at
        ORDER BY p.created_at DESC LIMIT 1) j
      WHERE v.verdict IS NOT NULL AND j.agent_id IS NOT NULL
        AND v.created_at >= ${from}::timestamptz AND v.created_at < ${to}::timestamptz)
    SELECT agent_id::text AS "agentId", count(*)::int AS total,
      count(*) FILTER (WHERE verdict = 'pass')::int AS passed,
      count(*) FILTER (WHERE returned)::int AS returned,
      ${ids('id::text ORDER BY created_at DESC')} AS ids,
      (array_agg(id::text ORDER BY created_at DESC) FILTER (WHERE returned))[1:${limit}] AS "returnIds"
    FROM judged GROUP BY 1`);
}

/**
 * Tasks merged in the period (a completed merge run) that the agent had a completed run on before
 * the merge, with the recorded cost of all its runs on them; a run with no priced usage is unknown.
 * Revert state (#174) comes from the merge run; with several merge runs on a task any revert counts.
 */
function mergeRows(from: string, to: string) {
  return db.execute<Row>(dsql`
    WITH merged AS (
      SELECT m.task_id, min(m.created_at) AS merged_at, min(m.id::text) AS merge_id,
        bool_or(m.reverted_by IS NOT NULL) AS reverted,
        bool_or(m.revert_checked_at IS NULL AND m.reverted_by IS NULL) AS unchecked
      FROM runs m
      WHERE m.input->'merge' IS NOT NULL AND m.status = 'completed' AND m.task_id IS NOT NULL
        AND m.created_at >= ${from}::timestamptz AND m.created_at < ${to}::timestamptz
      GROUP BY m.task_id),
    work AS (
      SELECT r.agent_id, m.task_id, m.merge_id, m.reverted, m.unchecked, r.id, r.status, c.cost
      FROM merged m JOIN runs r ON r.task_id = m.task_id AND r.created_at < m.merged_at
      CROSS JOIN LATERAL (SELECT CASE WHEN count(*) = 0 OR bool_or(u.cost_usd IS NULL) THEN NULL
        ELSE sum(u.cost_usd) END AS cost FROM run_usage u WHERE u.run_id = r.id) c
      WHERE r.agent_id IS NOT NULL)
    SELECT w.agent_id::text AS "agentId", count(DISTINCT w.task_id)::int AS tasks,
      (array_agg(DISTINCT w.merge_id))[1:${limit}] AS "mergeIds",
      sum(w.cost)::float8 AS cost, bool_or(w.cost IS NULL) AS "unknownCost",
      ${ids('w.id::text')} AS "costIds",
      count(DISTINCT w.task_id) FILTER (WHERE w.reverted)::int AS reverted,
      bool_or(w.unchecked) AS "uncheckedReverts",
      (array_agg(DISTINCT w.merge_id) FILTER (WHERE w.reverted))[1:${limit}] AS "revertIds"
    FROM work w
    WHERE EXISTS (SELECT 1 FROM work x
      WHERE x.agent_id = w.agent_id AND x.task_id = w.task_id AND x.status = 'completed')
    GROUP BY 1`);
}

/** Tasks whose workflow ended `done` in the period: first run on the task to the `end` hand-off. */
function doneRows(from: string, to: string) {
  return db.execute<Row>(dsql`
    WITH done AS (
      SELECT DISTINCT r.agent_id, h.from_run_id, h.created_at - s.started AS took
      FROM workflow_instances i JOIN handoffs h ON h.instance_id = i.id AND h.reason = 'end'
      JOIN runs r ON ${instanceOf('r')} = i.id::text AND r.agent_id IS NOT NULL
      CROSS JOIN LATERAL (SELECT min(t.created_at) AS started FROM runs t WHERE t.task_id = i.task_id) s
      WHERE i.status = 'done'
        AND h.created_at >= ${from}::timestamptz AND h.created_at < ${to}::timestamptz)
    SELECT agent_id::text AS "agentId",
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM took)) AS median,
      ${ids('from_run_id::text')} AS ids
    FROM done GROUP BY 1`);
}

type RunTotals = Record<'completed' | 'failed' | 'interrupted', Metric>;

function runTotals(
  rows: { agentId: string; status: string; day: string; n: number; ids: string[] }[],
) {
  const totals = new Map<string, RunTotals>();
  const days = new Map<string, Map<string, AgentMetricsDay>>();
  for (const r of rows) {
    const status = r.status as keyof RunTotals;
    const t = totals.get(r.agentId) ?? {
      completed: metric(0),
      failed: metric(0),
      interrupted: metric(0),
    };
    t[status] = metric(t[status].value! + r.n, [...r.ids, ...t[status].runIds]);
    totals.set(r.agentId, t);
    const agentDays = days.get(r.agentId) ?? new Map<string, AgentMetricsDay>();
    const d = agentDays.get(r.day) ?? { day: r.day, completed: 0, failed: 0, interrupted: 0 };
    d[status] += r.n;
    days.set(r.agentId, agentDays.set(r.day, d));
  }
  for (const t of totals.values())
    for (const m of Object.values(t)) m.runIds = m.runIds.slice(0, METRIC_RUN_IDS);
  return { totals, days };
}

export async function agentMetrics(q: AgentMetricsQuery): Promise<AgentMetricsReport> {
  const from = q.from.toISOString();
  const to = q.to.toISOString();
  const [agents, runs, verdicts, merges, done] = await Promise.all([
    db.execute<{ id: string; name: string; archived: boolean }>(
      dsql`SELECT id::text, name, archived_at IS NOT NULL AS archived FROM agents ORDER BY name`,
    ),
    runRows(from, to),
    verdictRows(from, to).then(byAgent),
    mergeRows(from, to).then(byAgent),
    doneRows(from, to).then(byAgent),
  ]);
  const { totals, days } = runTotals([...runs]);
  const none = metric(null);
  const list = agents.map((a): AgentMetrics => {
    const t = totals.get(a.id);
    const v = verdicts.get(a.id);
    const m = merges.get(a.id);
    const d = done.get(a.id);
    const ended = t ? t.completed.value! + t.failed.value! + t.interrupted.value! : 0;
    const tasks = num(m?.tasks);
    return {
      agentId: a.id,
      name: a.name,
      completed: t?.completed ?? none,
      failed: t?.failed ?? none,
      interrupted: t?.interrupted ?? none,
      successRate: t ? metric(t.completed.value! / ended, t.completed.runIds) : none,
      reviewPassRate: v ? metric(Number(v.passed) / Number(v.total), v.ids) : none,
      qaReturns: v ? metric(Number(v.returned), v.returnIds) : none,
      // Worked in the period but nothing merged is a real 0; no runs at all is no data.
      mergedTasks: m ? metric(tasks, m.mergeIds) : t ? metric(0) : none,
      costPerMergedTaskUsd:
        m && !m.unknownCost ? metric(round6(Number(m.cost) / tasks!), m.costIds) : none,
      // A merge not checked for a revert yet makes the count unknown, not 0.
      revertedMerges:
        m && !m.uncheckedReverts
          ? metric(Number(m.reverted), m.revertIds)
          : m
            ? none
            : t
              ? metric(0)
              : none,
      medianTimeToDoneSeconds: d ? metric(Math.round(Number(d.median)), d.ids) : none,
      daily: [...(days.get(a.id)?.values() ?? [])],
    };
  });
  const hasData = (x: AgentMetrics) =>
    Object.values(x).some((m) => (m as Metric | undefined)?.value != null);
  return {
    from,
    to,
    timeZone: BUDGET_TIME_ZONE,
    // Archived agents are listed only while they still have numbers in the period.
    agents: list.filter((x, i) => !agents[i].archived || hasData(x)),
  };
}
