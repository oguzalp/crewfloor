/**
 * Wipes the public demo's database and rebuilds it as a fresh install would (migrations, price
 * book, CEO). Refuses any database whose name does not contain "demo", so pointing the demo at a
 * real workspace by mistake cannot erase it.
 */
import { sql } from '../db.js';
import { migrate } from '../migrate.js';
import { seedPriceBook } from '../usage.js';
import { ensureCeo } from '../ceo.js';

export const demoDatabaseName = (name: string) => /demo/i.test(name);

export async function resetDatabase() {
  const [{ name }] = await sql<{ name: string }[]>`SELECT current_database() AS name`;
  if (!demoDatabaseName(name))
    throw new Error(`Refusing to reset "${name}": a demo database name must contain "demo"`);
  // Open browsers resume the event stream from their last cursor, so the new one starts past it.
  const [{ max }] = await sql<{ max: number }[]>`
    SELECT coalesce((SELECT max(cursor) FROM events), 0)::bigint AS max
    WHERE to_regclass('public.events') IS NOT NULL
    UNION ALL SELECT 0 LIMIT 1`;
  await sql.unsafe(
    'SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public; RESET client_min_messages;',
  );
  await migrate();
  await seedPriceBook();
  await ensureCeo();
  await sql`SELECT setval(pg_get_serial_sequence('events', 'cursor'), ${Number(max) + 1000})`;
}

/** Work that belongs together: every run of a task, or the runs of a chat. */
export type HistoryItem = { ms: number } & ({ taskId: string } | { conversationId: string });

// Every time column a finished task's screens show, by how its rows belong to the runs.
const timeColumns = [
  ['runs', 'id', ['created_at', 'updated_at']],
  ['events', 'run_id', ['at']],
  ['sessions', 'run_id', ['last_seen']],
  ['run_usage', 'run_id', ['updated_at']],
  ['run_tests', 'run_id', ['reported_at']],
  ['deliverables', 'run_id', ['created_at', 'decided_at']],
  ['run_images', 'run_id', ['created_at']],
  ['approvals', 'run_id', ['created_at', 'resolved_at']],
  ['agent_notes', 'run_id', ['created_at', 'updated_at']],
] as const;

/**
 * Moves finished history back in time, so the calendar, charts and run list show days of work.
 * History is played fast, so the times of an item are also spread by `stretch` around its end:
 * a run of seconds reads as one of minutes. Offsets stay inside the current month, so budgets
 * count them in this period.
 */
export async function backdate(items: HistoryItem[], stretch = 1) {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  // A day's margin: budget periods follow the workspace's time zone, not UTC.
  const room = Date.now() - monthStart.getTime() - 86_400_000;
  for (const item of items) {
    const off = Math.max(0, Math.min(item.ms, room));
    await sql.begin(async (tx) => {
      const mine =
        'taskId' in item
          ? tx`task_id = ${item.taskId}`
          : tx`conversation_id = ${item.conversationId}`;
      const runs = await tx<{ id: string; end: Date }[]>`
        SELECT id, max(updated_at) OVER () AS end FROM runs WHERE ${mine}`;
      if (!runs.length) return;
      const ids = runs.map((r) => r.id);
      const end = tx`${runs[0]!.end}::timestamptz`;
      const moved = (column: string) => tx`${tx(column)} = ${end}
        - (${end} - ${tx(column)}) * ${stretch}::float8 - ${off} * interval '1 millisecond'`;
      const set = (columns: readonly string[]) =>
        columns.map((c, i) => (i ? tx`, ${moved(c)}` : moved(c)));
      for (const [table, key, columns] of timeColumns)
        await tx`UPDATE ${tx(table)} SET ${set(columns)} WHERE ${tx(key)} IN ${tx(ids)}`;
      if ('conversationId' in item) {
        await tx`UPDATE conversations SET ${set(['created_at', 'updated_at'])}
          WHERE id = ${item.conversationId}`;
        return;
      }
      const { taskId } = item;
      await tx`UPDATE handoffs SET ${set(['created_at'])} WHERE instance_id IN
        (SELECT id FROM workflow_instances WHERE task_id = ${taskId})`;
      await tx`UPDATE workflow_instances SET ${set(['created_at', 'updated_at'])}
        WHERE task_id = ${taskId}`;
      await tx`UPDATE task_comments SET ${set(['created_at', 'updated_at'])}
        WHERE task_id = ${taskId}`;
      await tx`UPDATE tasks SET created_at = least(created_at,
          (SELECT min(created_at) FROM runs WHERE task_id = ${taskId}) - interval '1 hour')
        WHERE id = ${taskId}`;
    });
  }
}
