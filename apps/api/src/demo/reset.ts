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

/**
 * Moves finished history runs back in time, so the calendar, charts and run list show days of
 * work. Offsets stay inside the current month, so budgets count them in this period.
 */
export async function backdate(runs: { runId: string; taskId: string | null; ms: number }[]) {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  // A day's margin: budget periods follow the workspace's time zone, not UTC.
  const room = Date.now() - monthStart.getTime() - 86_400_000;
  for (const { runId, taskId, ms } of runs) {
    const off = Math.max(0, Math.min(ms, room));
    if (!off) continue;
    await sql.begin(async (tx) => {
      await tx`UPDATE runs SET created_at = created_at - ${off} * interval '1 millisecond',
        updated_at = updated_at - ${off} * interval '1 millisecond' WHERE id = ${runId}`;
      await tx`UPDATE events SET at = at - ${off} * interval '1 millisecond' WHERE run_id = ${runId}`;
      await tx`UPDATE sessions SET last_seen = last_seen - ${off} * interval '1 millisecond' WHERE run_id = ${runId}`;
      await tx`UPDATE run_usage SET updated_at = updated_at - ${off} * interval '1 millisecond' WHERE run_id = ${runId}`;
      if (taskId)
        await tx`UPDATE tasks SET created_at = least(created_at, now() - ${off + 3_600_000} * interval '1 millisecond') WHERE id = ${taskId}`;
    });
  }
}
