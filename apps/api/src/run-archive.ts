import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';

/**
 * Run archive (#286): a finished run leaves the snapshot (Runs, Office, task cards) but keeps its
 * events, usage and budget spend. Only terminal runs; nothing about the run itself changes.
 */
const TERMINAL = ['completed', 'failed', 'cancelled', 'interrupted'];

export async function setRunArchived(id: string, archived: boolean) {
  const [run] = await db.select({ status: s.runs.status }).from(s.runs).where(eq(s.runs.id, id));
  if (!run) throw new NotFoundError('Run not found');
  if (archived && !TERMINAL.includes(run.status))
    throw new ConflictError('Only a finished run can be archived; stop it first');
  await db
    .update(s.runs)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(s.runs.id, id), archived ? isNull(s.runs.archivedAt) : undefined));
}

/** Archives every finished run, or those of one project; returns how many. */
export async function archiveFinishedRuns(projectId?: string) {
  const rows = await db
    .update(s.runs)
    .set({ archivedAt: new Date() })
    .where(
      and(
        isNull(s.runs.archivedAt),
        inArray(s.runs.status, TERMINAL),
        projectId ? eq(s.runs.projectId, projectId) : undefined,
      ),
    )
    .returning({ id: s.runs.id });
  return rows.length;
}

/** #223: archives the picked runs that are finished; the others stay. Returns how many. */
export const archiveRunsSchema = z.object({ ids: z.array(z.guid()).min(1).max(1000) });
export async function archiveRuns(raw: unknown) {
  const { ids } = archiveRunsSchema.parse(raw);
  const rows = await db
    .update(s.runs)
    .set({ archivedAt: new Date() })
    .where(
      and(inArray(s.runs.id, ids), isNull(s.runs.archivedAt), inArray(s.runs.status, TERMINAL)),
    )
    .returning({ id: s.runs.id });
  return rows.length;
}

export const runArchiveRoutes = Router();
const uuid = (raw: unknown) => z.guid().parse(raw);

runArchiveRoutes.get('/runs-archived', async (_req, res) => {
  res.json(
    await db
      .select()
      .from(s.runs)
      .where(isNotNull(s.runs.archivedAt))
      .orderBy(desc(s.runs.createdAt))
      .limit(200),
  );
});
export const runsPageQuerySchema = z.object({
  archived: z.enum(['true', 'false']).default('false'),
  projectId: z.guid().optional(),
  conversationId: z.guid().optional(),
  taskId: z.guid().optional(),
  /** The last run id of the previous page. */
  cursor: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Runs newest first, past the snapshot's 200: archived or not, optionally one project,
 * conversation or task. `nextCursor` is null on the last page.
 */
export async function runsPage(raw: unknown) {
  const q = runsPageQuerySchema.parse(raw);
  const [after] = q.cursor
    ? await db
        .select({ createdAt: s.runs.createdAt, id: s.runs.id })
        .from(s.runs)
        .where(eq(s.runs.id, q.cursor))
    : [];
  if (q.cursor && !after) throw new NotFoundError('Cursor run not found');
  const rows = await db
    .select()
    .from(s.runs)
    .where(
      and(
        q.archived === 'true' ? isNotNull(s.runs.archivedAt) : isNull(s.runs.archivedAt),
        q.projectId ? eq(s.runs.projectId, q.projectId) : undefined,
        q.conversationId ? eq(s.runs.conversationId, q.conversationId) : undefined,
        q.taskId ? eq(s.runs.taskId, q.taskId) : undefined,
        after
          ? or(
              lt(s.runs.createdAt, after.createdAt),
              and(eq(s.runs.createdAt, after.createdAt), lt(s.runs.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(s.runs.createdAt), desc(s.runs.id))
    .limit(q.limit + 1);
  const runs = rows.slice(0, q.limit);
  return { runs, nextCursor: rows.length > q.limit ? runs.at(-1)!.id : null };
}

runArchiveRoutes.get('/runs-page', async (req, res) => {
  res.json(await runsPage(req.query));
});
runArchiveRoutes.post('/runs/archive-finished', async (req, res) => {
  const { projectId } = z.object({ projectId: z.guid().optional() }).parse(req.body ?? {});
  res.json({ archived: await archiveFinishedRuns(projectId) });
});
runArchiveRoutes.post('/runs/archive', async (req, res) => {
  res.json({ archived: await archiveRuns(req.body) });
});
runArchiveRoutes.post('/runs/:id/archive', async (req, res) => {
  await setRunArchived(uuid(req.params.id), true);
  res.json({ ok: true });
});
runArchiveRoutes.post('/runs/:id/unarchive', async (req, res) => {
  await setRunArchived(uuid(req.params.id), false);
  res.json({ ok: true });
});
