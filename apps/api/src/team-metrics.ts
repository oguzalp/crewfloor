import { sql as dsql } from 'drizzle-orm';
import {
  BUDGET_TIME_ZONE,
  METRIC_RUN_IDS,
  type TeamMetrics,
  type UsageBucket,
} from '@crewfloor/shared';
import { db } from './db.js';
import type { PeriodWindow } from './period-window.js';

export type RunRow = {
  agentId: string;
  status: 'completed' | 'failed' | 'interrupted';
  day: string;
  n: number;
  ids: string[];
};

/** Terminal runs per agent, status and day; a run counts on the day it was created. */
export function runRows(from: string, to: string) {
  return db.execute<RunRow>(dsql`
    SELECT r.agent_id::text AS "agentId", r.status,
      to_char(r.created_at AT TIME ZONE ${BUDGET_TIME_ZONE}::text, 'YYYY-MM-DD') AS day,
      count(*)::int AS n, (array_agg(r.id::text ORDER BY r.created_at DESC))[1:${dsql.raw(String(METRIC_RUN_IDS))}] AS ids
    FROM runs r
    WHERE r.agent_id IS NOT NULL AND r.status IN ('completed', 'failed', 'interrupted')
      AND r.created_at >= ${from}::timestamptz AND r.created_at < ${to}::timestamptz
    GROUP BY 1, 2, 3 ORDER BY 3`);
}

/** First day of the bucket that holds a calendar day (YYYY-MM-DD); weeks start on Monday. */
export function bucketStart(day: string, bucket: UsageBucket) {
  if (bucket === 'day') return day;
  if (bucket === 'month') return `${day.slice(0, 7)}-01`;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const successRate = (rows: RunRow[]) => {
  const count = (list: RunRow[]) => list.reduce((sum, r) => sum + r.n, 0);
  const ended = count(rows);
  return ended ? count(rows.filter((r) => r.status === 'completed')) / ended : null;
};

/** Every merged task and finished workflow once, however many agents worked on it. */
async function outcomes(from: string, to: string) {
  const [merged, done] = await Promise.all([
    db.execute<{ tasks: number; reverted: number; unchecked: boolean | null }>(dsql`
      SELECT count(*)::int AS tasks, count(*) FILTER (WHERE m.reverted)::int AS reverted,
        bool_or(m.unchecked) AS unchecked
      FROM (SELECT bool_or(reverted_by IS NOT NULL) AS reverted,
          bool_or(revert_checked_at IS NULL AND reverted_by IS NULL) AS unchecked
        FROM runs WHERE input->'merge' IS NOT NULL AND status = 'completed' AND task_id IS NOT NULL
          AND created_at >= ${from}::timestamptz AND created_at < ${to}::timestamptz
        GROUP BY task_id) m`),
    db.execute<{ median: number | null }>(dsql`
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM d.took))::float8 AS median
      FROM (SELECT DISTINCT i.id, h.created_at - s.started AS took
        FROM workflow_instances i JOIN handoffs h ON h.instance_id = i.id AND h.reason = 'end'
        CROSS JOIN LATERAL (SELECT min(t.created_at) AS started FROM runs t
          WHERE t.task_id = i.task_id) s
        WHERE i.status = 'done' AND h.created_at >= ${from}::timestamptz
          AND h.created_at < ${to}::timestamptz) d`),
  ]);
  const median = done[0]?.median ?? null;
  return {
    mergedTasks: merged[0].tasks,
    revertedMerges: merged[0].unchecked ? null : merged[0].reverted,
    medianTimeToDoneSeconds: median === null ? null : Math.round(median),
  };
}

export async function teamMetrics(
  bucket: UsageBucket,
  w: PeriodWindow,
  runs: RunRow[],
): Promise<TeamMetrics> {
  const [before, rest] = await Promise.all([
    runRows(w.previousFrom, w.previousTo),
    outcomes(w.from, w.to),
  ]);
  const series = w.buckets.map(() => ({ completed: 0, failed: 0, interrupted: 0 }));
  const index = new Map(w.buckets.map((b, i) => [b, i]));
  for (const r of runs) {
    const at = index.get(bucketStart(r.day, bucket));
    if (at !== undefined) series[at][r.status] += r.n;
  }
  return {
    bucket,
    buckets: w.buckets,
    series,
    successRate: successRate(runs),
    previousSuccessRate: successRate([...before]),
    ...rest,
  };
}
