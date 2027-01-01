import type { TransactionSql } from 'postgres';
import { eq } from 'drizzle-orm';
import {
  cronOccurrences,
  heldBy,
  killSwitchSchema,
  launchSchema,
  nextCron,
  prevCron,
  scheduleWebhookSchema,
  type KillSwitch,
  type MessageValue,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { resolveLaunch } from './launch-agent.js';
import type { Starter } from './own-sign-in.js';
import {
  askToRun,
  expireConfirmations,
  fileRoutineTask,
  recordSkipped,
  type ScheduleRow,
} from './routines.js';
import { promptWithMessage } from './schedule-webhooks.js';
import * as s from './schema.js';

// `data` is the stored scheduleSchema body; legacy rows predate some fields, so it is read loosely.
type StoredSchedule = ScheduleRow & {
  data: Record<string, any>;
  webhook: unknown;
  switched_on_by: string | null;
};
type DueSchedule = StoredSchedule & { next_at: Date };
/** What starts it: an occurrence of the clock, or a message with its chosen fields (#192). */
type Cause = { at: Date; expiresAt: Date | null; values?: MessageValue[] | null };

/** Pause or enable a schedule; either clears the reason Crewfloor turned it off (#15). */
export async function setScheduleEnabled(id: string, enabled: boolean, by: Starter = null) {
  const [old] = await db.select().from(s.schedules).where(eq(s.schedules.id, id));
  if (!old) throw new Error('Schedule not found');
  const data = old.data as { kind?: string; cron?: string; timezone?: string };
  await db
    .update(s.schedules)
    .set({
      enabled,
      switchedOnBy: enabled ? by : null,
      disabledReason: null,
      ...(enabled && data.kind === 'cron' ? { nextAt: nextCron(data.cron!, data.timezone!) } : {}),
    })
    .where(eq(s.schedules.id, id));
  if (!enabled)
    await sql.begin(async (tx) => {
      await expireConfirmations(tx, id);
      await dropWaiting(tx, id);
    });
}

/** Messages in line when the schedule is paused or held never start later (#192). */
export const dropWaiting = (tx: TransactionSql, id: string) =>
  tx`UPDATE schedule_deliveries SET state='paused', field_values=NULL WHERE schedule_id=${id} AND state='waiting'`;

const lockSchedules = (tx: TransactionSql) => tx`SELECT pg_advisory_xact_lock(765433)`;
async function readKillSwitch(tx: TransactionSql) {
  const [row] = await tx`SELECT value FROM settings WHERE key='killSwitch'`;
  return killSwitchSchema.parse(row?.value ?? {});
}
async function isBusy(tx: TransactionSql, id: string) {
  const [busy] =
    await tx`SELECT id FROM runs WHERE schedule_id=${id} AND status IN ('queued','dispatching','running','waiting_approval') LIMIT 1`;
  return !!busy;
}

/**
 * Queues the run of one occurrence or message. `held` when the kill switch holds its agent;
 * `failed` when its launch cannot be resolved, which turns the schedule off and keeps the reason.
 */
async function startSchedule(
  tx: TransactionSql,
  row: StoredSchedule,
  killSwitch: KillSwitch,
  cause: Cause,
): Promise<{ runId: string } | 'held' | 'failed'> {
  const { data } = row;
  let failure = 'Its launch could not be resolved';
  const own = row.webhook && scheduleWebhookSchema.parse(row.webhook).ownPermissions;
  const resolved = await Promise.resolve()
    .then(() => {
      const stored = launchSchema.parse(data.launch);
      const launch = {
        ...stored,
        prompt: promptWithMessage(stored.prompt, cause.values ?? null),
        // #192: outside text limits what the run does without asking, unless an admin lifted that.
        ...(cause.values?.length && !own ? { outsideText: true as const } : {}),
      };
      return resolveLaunch(tx, launch, { startedBy: row.switched_on_by });
    })
    .catch((error: unknown) => {
      if (error instanceof Error && error.message) failure = error.message;
      return null;
    });
  if (!resolved) {
    // #15: kept, so the calendar can say why the schedule stopped.
    await tx`UPDATE schedules SET enabled=false, disabled_reason=${failure} WHERE id=${row.id}`;
    return 'failed';
  }
  const { launch, agentId, carry } = resolved;
  const [agent] = agentId ? await tx`SELECT department_id FROM agents WHERE id=${agentId}` : [];
  if (heldBy(killSwitch, { agentId, departmentId: agent?.department_id })) return 'held';
  const taskId = data.taskTemplate
    ? await fileRoutineTask(tx, data.taskTemplate)
    : launch.taskId || null;
  const input = { ...launch, taskId, ...carry };
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,schedule_id,provider,prompt,input,agent_id,reason,started_by) VALUES(${launch.projectId},${taskId},${row.id},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId},${row.confirm ? 'confirm' : null},${row.switched_on_by}) RETURNING id`;
  if (row.confirm)
    await askToRun(tx, row, run.id, cause.at, cause.expiresAt, cause.values !== undefined);
  return { runId: run.id as string };
}

/**
 * Fires due schedules. Catch-up: of the cron occurrences missed since `next_at`, only the latest
 * may run; the rest (and every occurrence that could not run) are recorded as skipped.
 */
export async function scheduleTick(now = new Date()) {
  await sql.begin(async (tx) => {
    await lockSchedules(tx);
    const killSwitch = await readKillSwitch(tx);
    const due = await tx<
      DueSchedule[]
    >`SELECT * FROM schedules WHERE enabled=true AND next_at<=${now} FOR UPDATE`;
    for (const row of due) {
      const data = row.data;
      const cron = data.kind === 'cron';
      if (row.confirm) await expireConfirmations(tx, row.id, 'clock');
      const busy = await isBusy(tx, row.id);
      const occurrence = cron ? prevCron(data.cron, data.timezone, now) : new Date(row.next_at);
      const nextAt = cron ? nextCron(data.cron, data.timezone, now) : null;
      let held = killSwitch.all;
      let fired = false;
      // The runner need not be online: dispatch holds the run with reason 'runner_offline', so the
      // catch-up survives a worker tick that wins the race against the runner's first heartbeat.
      if (!busy && !held) {
        const started = await startSchedule(tx, row, killSwitch, {
          at: occurrence,
          expiresAt: nextAt,
        });
        if (started === 'failed') continue;
        held = started === 'held';
        fired = !held;
      }
      // Held is treated like busy: a one-time schedule stays due, a cron fire is skipped.
      if (!cron) {
        if (!busy && !held) await tx`UPDATE schedules SET enabled=false WHERE id=${row.id}`;
        continue;
      }
      // shortcut: at most 100 skipped events per tick; a longer outage records only the oldest 100.
      const missedUntil = fired ? new Date(occurrence.getTime() - 1) : now;
      const missed = cronOccurrences(data.cron, data.timezone, row.next_at, missedUntil, 100);
      await recordSkipped(tx, row, missed);
      await tx`UPDATE schedules SET next_at=${nextAt} WHERE id=${row.id}`;
    }
  });
}

/**
 * Starts the oldest waiting message of each schedule, one run at a time (#192). Each schedule has a
 * transaction of its own: one that fails is logged, stays in line and holds up no other.
 */
export async function scheduleMessageTick() {
  const waiting = await sql<{ id: string }[]>`
    SELECT schedule_id AS id FROM schedule_deliveries WHERE state='waiting'
    UNION SELECT d.schedule_id FROM schedule_deliveries d JOIN runs r ON r.id=d.run_id
      WHERE r.status='queued' AND r.reason='confirm' AND r.created_at < now() - interval '24 hours'`;
  for (const { id } of waiting)
    try {
      await sql.begin((tx) => startMessage(tx, id));
    } catch (e) {
      console.error(`Schedule ${id}: message not started:`, e instanceof Error ? e.message : e);
    }
}

async function startMessage(tx: TransactionSql, id: string) {
  await lockSchedules(tx);
  const [row] = await tx<
    (StoredSchedule & { enabled: boolean })[]
  >`SELECT * FROM schedules WHERE id=${id} FOR UPDATE`;
  if (!row) return;
  await expireConfirmations(tx, id, 'overdue');
  await tx`UPDATE schedule_deliveries SET state='expired', field_values=NULL
    WHERE schedule_id=${id} AND state='waiting' AND received_at < now() - interval '24 hours'`;
  const killSwitch = await readKillSwitch(tx);
  if (!row.enabled || !row.webhook || killSwitch.all) return dropWaiting(tx, id);
  const [next] = await tx`SELECT id, field_values, received_at FROM schedule_deliveries
    WHERE schedule_id=${id} AND state='waiting' ORDER BY received_at, id LIMIT 1`;
  if (!next || (await isBusy(tx, id))) return;
  const started = await startSchedule(tx, row, killSwitch, {
    at: next.received_at,
    expiresAt: new Date(Date.now() + 24 * 3600_000),
    values: next.field_values,
  });
  if (typeof started === 'string') return dropWaiting(tx, id);
  await tx`UPDATE schedule_deliveries SET state='started', field_values=NULL, run_id=${started.runId} WHERE id=${next.id}`;
}
