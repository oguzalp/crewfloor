import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, lt } from 'drizzle-orm';
import { NotFoundError } from './agents.js';
import { db, sql } from './db.js';
import * as s from './schema.js';

export const RUN_EVENTS_PAGE = 1000;
const SESSION_RUNS_MAX = 50;

export const runEventsQuerySchema = z.object({
  /** Only events before this cursor; without it, the newest page. */
  before: z.coerce.number().int().positive().optional(),
});

/** One page of a run's events, oldest first, and whether older ones exist (#221). */
export async function runEvents(runId: string, before?: number) {
  const rows = await db
    .select()
    .from(s.events)
    .where(and(eq(s.events.runId, runId), before ? lt(s.events.cursor, before) : undefined))
    .orderBy(desc(s.events.cursor))
    .limit(RUN_EVENTS_PAGE + 1);
  return {
    events: rows.slice(0, RUN_EVENTS_PAGE).reverse(),
    hasOlder: rows.length > RUN_EVENTS_PAGE,
  };
}

/**
 * The runs of the run's provider session, itself included, oldest first: together they are one
 * conversation (#221). A continuation has no session id of its own until it starts, so its input
 * counts too.
 */
export async function sessionRuns(id: string) {
  const [run] = await sql`SELECT coalesce(session_id, input->>'sessionId') AS session
    FROM runs WHERE id=${id}`;
  if (!run) throw new NotFoundError('Run not found');
  if (!run.session) return [];
  const rows = await sql`SELECT id, prompt, status, reply, error, created_at AS "createdAt"
    FROM runs WHERE session_id=${run.session} OR input->>'sessionId'=${run.session}
    ORDER BY created_at DESC LIMIT ${SESSION_RUNS_MAX}`;
  return rows.reverse();
}

export const runEventsRoutes = Router();
runEventsRoutes.get('/runs/:id/events', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  const { before } = runEventsQuerySchema.parse(req.query);
  const [run] = await db.select({ id: s.runs.id }).from(s.runs).where(eq(s.runs.id, id));
  if (!run) throw new NotFoundError('Run not found');
  res.json(await runEvents(id, before));
});
runEventsRoutes.get('/runs/:id/session', async (req, res) => {
  res.json(await sessionRuns(z.guid().parse(req.params.id)));
});
