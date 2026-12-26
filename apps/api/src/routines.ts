import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { and, eq, isNull, notExists } from 'drizzle-orm';
import type { Tx } from './db.js';
import * as s from './schema.js';

export type ScheduleRow = { id: string; name: string; confirm: boolean };

/** Files the routine's task for one occurrence; the run that follows works on it. */
export async function fileRoutineTask(
  tx: TransactionSql,
  template: { title: string; brief?: string },
) {
  const [task] =
    await tx`INSERT INTO tasks(title,description) VALUES(${template.title},${template.brief ?? ''}) RETURNING id`;
  return task.id as string;
}

/** A confirmed routine's run waits queued (reason 'confirm') on one "Run <name> now?" approval. */
export async function askToRun(
  tx: TransactionSql,
  row: ScheduleRow,
  runId: string,
  occurrence: Date,
  expiresAt: Date | null,
  // #192: asked by a message, not by the clock.
  byMessage = false,
) {
  const request = {
    kind: 'routine',
    title: `Run ${row.name} now?`,
    scheduleId: row.id,
    occurrence: occurrence.toISOString(),
    expiresAt: expiresAt?.toISOString() ?? null,
    ...(byMessage ? { byMessage } : {}),
  };
  await tx`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${runId},${tx.json(request)})`;
}

/**
 * An unanswered confirmation expires when the next occurrence comes due, or when its schedule is
 * paused or deleted: its run is cancelled and the task filed for it removed. One that a webhook
 * message asked for (#192) outlives the clock and expires after a day (`overdue`).
 */
export async function expireConfirmations(
  tx: TransactionSql,
  scheduleId: string,
  which: 'all' | 'clock' | 'overdue' = 'all',
) {
  const byMessage = tx`EXISTS (SELECT 1 FROM schedule_deliveries d WHERE d.run_id=runs.id)`;
  const only = {
    all: tx``,
    clock: tx`AND NOT ${byMessage}`,
    overdue: tx`AND ${byMessage} AND created_at < now() - interval '24 hours'`,
  }[which];
  const runs =
    await tx`UPDATE runs SET status='cancelled', reason=NULL, task_id=NULL, updated_at=now() FROM (SELECT id, task_id FROM runs WHERE schedule_id=${scheduleId} AND status='queued' AND reason='confirm' ${only} FOR UPDATE) old WHERE runs.id=old.id RETURNING runs.id, old.task_id`;
  if (!runs.length) return;
  const ids = runs.map((r) => r.id as string);
  await tx`UPDATE approvals SET decision='expired', resolved_at=now() WHERE run_id IN ${tx(ids)} AND decision IS NULL`;
  const tasks = runs.flatMap((r) => (r.task_id ? [r.task_id as string] : []));
  // Another run launched on the task from the board keeps it (runs.task_id has no cascade).
  if (tasks.length)
    await tx`DELETE FROM tasks WHERE id IN ${tx(tasks)} AND NOT EXISTS (SELECT 1 FROM runs WHERE runs.task_id=tasks.id)`;
}

/**
 * A routine's confirm run that will never run drops the task filed for it, so skipped asks leave
 * no orphans. A workflow's confirm run (no schedule) works on a real task, which stays.
 */
export async function dropRoutineTask(tx: Tx, run: typeof s.runs.$inferSelect) {
  if (run.reason !== 'confirm' || !run.taskId || !run.scheduleId) return;
  await tx.update(s.runs).set({ taskId: null }).where(eq(s.runs.id, run.id));
  const otherRuns = tx.select({ id: s.runs.id }).from(s.runs).where(eq(s.runs.taskId, s.tasks.id));
  await tx.delete(s.tasks).where(and(eq(s.tasks.id, run.taskId), notExists(otherRuns)));
}

/** One `schedule_skipped` event per missed occurrence; the deterministic source id keeps it single. */
export async function recordSkipped(tx: TransactionSql, row: ScheduleRow, occurrences: Date[]) {
  if (!occurrences.length) return;
  const events = occurrences.map((at) => ({
    id: randomUUID(),
    source_id: `schedule:${row.id}:${at.toISOString()}`,
    sequence: 0,
    type: 'schedule_skipped',
    data: tx.json({ scheduleId: row.id, name: row.name, occurrence: at.toISOString() }),
  }));
  await tx`INSERT INTO events ${tx(events)} ON CONFLICT DO NOTHING`;
}

/** Allow releases the run to dispatch; deny cancels it. Either way the inbox card closes. */
export async function resolveRoutineApproval(
  tx: Tx,
  run: typeof s.runs.$inferSelect,
  id: string,
  decision: 'allow' | 'deny',
  decidedBy: string | null,
) {
  if (run.status !== 'queued' || run.reason !== 'confirm')
    throw new Error('Run is no longer waiting for confirmation');
  await tx
    .update(s.approvals)
    .set({ decision, decidedBy, resolvedAt: new Date() })
    .where(and(eq(s.approvals.id, id), isNull(s.approvals.decision)));
  if (decision === 'deny') await dropRoutineTask(tx, run);
  await tx
    .update(s.runs)
    .set(
      decision === 'allow'
        ? { reason: null, updatedAt: new Date() }
        : { status: 'cancelled', reason: null, updatedAt: new Date() },
    )
    .where(eq(s.runs.id, run.id));
}
