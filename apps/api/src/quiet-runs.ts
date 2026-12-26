import { quietRuns } from '@crewfloor/shared';
import { sql } from './db.js';
import { runnerReports } from './runners.js';
import { runnerOnline } from './service.js';

const CHECK_MS = 60_000;
/** A longer gap between two checks means the computer slept or the worker stood still. */
const GAP_MS = 180_000;

export type QuietFacts = {
  status: string;
  reason: string | null;
  /** An open question or permission request. */
  asking: boolean;
  /** The last sign of life; for a queued run, when it began to wait for this reason. */
  since: number;
  quietSince: number | null;
  /** Its runner answers. */
  online: boolean;
  /** Since when this check could have seen a sign of life; silence before that counts for nothing. */
  watchedSince: number;
};

/** Since when the run is quiet, or null. An existing mark stays until there is a sign of life. */
export function quietSince(run: QuietFacts, limitMs: number | null, now: number) {
  const running = run.status === 'running' && !run.asking;
  const stranded = run.status === 'queued' && run.reason === 'runner_offline';
  if (limitMs === null || (!running && !stranded)) return null;
  if (run.quietSince !== null && run.since <= run.quietSince) return run.quietSince;
  // Nothing is heard from an offline runner, so its runs may well be working.
  if (running && !run.online) return null;
  return now - Math.max(run.since, run.watchedSince) >= limitMs ? run.since : null;
}

// In memory on purpose: after a restart the worker has not been watching either.
const watch = { last: 0, since: 0, runners: new Map<string, number>() };

type Row = Omit<QuietFacts, 'since' | 'quietSince' | 'online' | 'watchedSince'> & {
  id: string;
  runner_id: string;
  since: Date;
  quiet_since: Date | null;
};

/** #189, in the worker's tick: once a minute marks and clears quiet runs. It never stops one. */
export async function quietTick(now = Date.now()) {
  if (now - watch.last < CHECK_MS) return;
  if (now - watch.last > GAP_MS) {
    watch.since = now;
    watch.runners.clear();
  }
  watch.last = now;
  for (const [id, report] of await runnerReports())
    if (!runnerOnline(report, now)) watch.runners.delete(id);
    else if (!watch.runners.has(id)) watch.runners.set(id, now);

  const [setting] = await sql`SELECT value FROM settings WHERE key='quietRuns'`;
  const { minutes } = quietRuns(setting?.value);
  const rows = await sql<Row[]>`
    SELECT r.id, r.status, r.reason, r.quiet_since, p.runner_id,
      EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = r.id AND a.decision IS NULL) AS asking,
      CASE WHEN r.status = 'running' THEN greatest(r.updated_at,
        (SELECT e.at FROM events e WHERE e.run_id = r.id ORDER BY e.cursor DESC LIMIT 1))
        ELSE r.updated_at END AS since
    FROM runs r JOIN projects p ON p.id = r.project_id
    WHERE r.status = 'running' OR (r.status = 'queued' AND r.reason = 'runner_offline')
      OR r.quiet_since IS NOT NULL`;
  for (const row of rows) {
    const old = row.quiet_since?.getTime() ?? null;
    const online = watch.runners.get(row.runner_id);
    const next = quietSince(
      {
        ...row,
        since: row.since.getTime(),
        quietSince: old,
        online: online !== undefined,
        watchedSince: row.status === 'running' ? (online ?? now) : watch.since,
      },
      minutes === null ? null : minutes * 60_000,
      now,
    );
    if (next === old) continue;
    // Not `updated_at`: the mark is no sign of life. A run that moved on meanwhile is left alone.
    await sql`UPDATE runs SET quiet_since=${next === null ? null : new Date(next)},
        quiet_at=${next === null ? null : new Date(now)}
      WHERE id=${row.id} AND status=${row.status}`;
  }
}
