import { sql as dsql } from 'drizzle-orm';
import { BUDGET_TIME_ZONE, type UsageBucket } from '@crewfloor/shared';
import { db } from './db.js';

export interface PeriodWindow {
  /** First day of each bucket in BUDGET_TIME_ZONE, oldest first. */
  buckets: string[];
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
}

/**
 * The last `count` calendar buckets up to `now`, and the `count` before them up to the same point.
 * Computed on local wall time in Postgres, so a clock change never moves a bucket edge.
 */
export async function periodWindow(
  bucket: UsageBucket,
  count: number,
  now: Date,
): Promise<PeriodWindow> {
  const zone = dsql`${BUDGET_TIME_ZONE}::text`;
  const [row] = await db.execute<Record<string, unknown> & PeriodWindow>(dsql`
    SELECT (SELECT array_agg(to_char(d, 'YYYY-MM-DD') ORDER BY d)
        FROM generate_series(w.first, w.running, w.step) d) AS buckets,
      w.first AT TIME ZONE ${zone} AS "from", w.now AS "to",
      (w.first - ${count}::int * w.step) AT TIME ZONE ${zone} AS "previousFrom",
      (w.local - ${count}::int * w.step) AT TIME ZONE ${zone} AS "previousTo"
    FROM (SELECT x.*, date_trunc(${bucket}::text, x.local) AS running,
        date_trunc(${bucket}::text, x.local) - (${count}::int - 1) * x.step AS first
      FROM (SELECT ${now.toISOString()}::timestamptz AS now,
        ${now.toISOString()}::timestamptz AT TIME ZONE ${zone} AS local,
        ('1 ' || ${bucket}::text)::interval AS step) x) w`);
  const iso = (x: string) => new Date(x).toISOString();
  return {
    buckets: row.buckets,
    from: iso(row.from),
    to: iso(row.to),
    previousFrom: iso(row.previousFrom),
    previousTo: iso(row.previousTo),
  };
}
