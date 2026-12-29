import { z } from 'zod';
import { and, asc, count, desc, eq, gte, inArray, notInArray, or, sql as dsql } from 'drizzle-orm';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';

export const OPEN = ['running', 'waiting', 'escalated'];
const i = s.workflowInstances;

/** #139: per instance, the branch runs of its current step's current visit (none off a parallel step). */
async function currentBranches(instanceIds: string[]) {
  if (!instanceIds.length) return [];
  return db.execute<{
    instanceId: string;
    branch: string;
    runId: string;
    status: string;
    outcome: string | null;
    agentId: string | null;
  }>(dsql`SELECT b.instance_id AS "instanceId", b.branch, b.run_id AS "runId", r.status,
      r.outcome, r.agent_id AS "agentId"
    FROM workflow_branch_runs b JOIN workflow_instances i ON i.id = b.instance_id
      AND b.step_id = i.current_step_id AND b.depth = i.depth
    JOIN runs r ON r.id = b.run_id
    WHERE b.instance_id IN ${instanceIds} ORDER BY b.position`);
}

/** Adds to each instance its hand-offs in order and the branch runs of its current step. */
async function withPath(instances: (typeof i.$inferSelect)[]) {
  const ids = instances.map((x) => x.id);
  const handoffs = ids.length
    ? await db
        .select()
        .from(s.handoffs)
        .where(inArray(s.handoffs.instanceId, ids))
        .orderBy(asc(s.handoffs.createdAt))
    : [];
  const branches = await currentBranches(ids);
  return instances.map((x) => ({
    ...x,
    handoffs: handoffs.filter((h) => h.instanceId === x.id),
    // #139: the branch runs of the current visit when the instance is on a parallel step.
    branches: branches.filter((b) => b.instanceId === x.id).map(({ instanceId: _, ...b }) => b),
  }));
}

export const instancesQuerySchema = z.object({
  /** `open` leaves out the instances that ended. */
  state: z.enum(['open']).optional(),
});

/** A workflow's instances, oldest first. */
export async function listInstances(workflowId: string, raw: unknown) {
  const { state } = instancesQuerySchema.parse(raw);
  return withPath(
    await db
      .select()
      .from(i)
      .where(and(eq(i.workflowId, workflowId), state && inArray(i.status, OPEN)))
      .orderBy(asc(i.createdAt)),
  );
}

export async function getInstance(workflowId: string, id: string) {
  const [instance] = await withPath(
    await db
      .select()
      .from(i)
      .where(and(eq(i.workflowId, workflowId), eq(i.id, id))),
  );
  if (!instance) throw new NotFoundError('Workflow instance not found');
  return instance;
}

/** Each task's newest instance per workflow: the task is finished when that one has ended. */
const latestInstances = (workflowId?: string) =>
  db
    .selectDistinctOn([i.workflowId, i.taskId])
    .from(i)
    .where(workflowId ? eq(i.workflowId, workflowId) : undefined)
    .orderBy(i.workflowId, i.taskId, desc(i.createdAt), desc(i.id))
    .as('latest');

export type Finished = {
  count: number;
  last: {
    taskId: string;
    title: string;
    externalUrl: string | null;
    status: string;
    finishedAt: Date;
  } | null;
};

/** How many tasks finished each workflow and the last one (#239), in two queries for all of them. */
export async function finishedByWorkflow(workflowId?: string) {
  const latest = latestInstances(workflowId);
  const ended = notInArray(latest.status, OPEN);
  const [counts, last] = await Promise.all([
    db
      .select({ workflowId: latest.workflowId, count: count() })
      .from(latest)
      .where(ended)
      .groupBy(latest.workflowId),
    db
      .selectDistinctOn([latest.workflowId], {
        workflowId: latest.workflowId,
        taskId: latest.taskId,
        title: s.tasks.title,
        externalUrl: s.tasks.externalUrl,
        status: latest.status,
        finishedAt: latest.updatedAt,
      })
      .from(latest)
      .innerJoin(s.tasks, eq(s.tasks.id, latest.taskId))
      .where(ended)
      .orderBy(latest.workflowId, desc(latest.updatedAt), desc(latest.id)),
  ]);
  const lastOf = new Map(last.map(({ workflowId: id, ...x }) => [id, x]));
  const byId = new Map<string, Finished>(
    counts.map((x) => [x.workflowId, { count: x.count, last: lastOf.get(x.workflowId) ?? null }]),
  );
  return (id: string): Finished => byId.get(id) ?? { count: 0, last: null };
}

export const finishedQuerySchema = z.object({
  /** Part of the task's title, tracker link or id. */
  q: z.string().trim().max(200).optional(),
  status: z.enum(['done', 'cancelled']).optional(),
  /** Finished in the last so many days. */
  days: z.coerce.number().int().min(1).max(3650).optional(),
  /** The last instance id of the previous page. */
  cursor: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});

/**
 * The tasks that finished a workflow (#239), last finished first, one row per task: its newest
 * instance, with the older ones as `earlier`. `total` counts every match, `nextCursor` is null on
 * the last page.
 */
export async function finishedTasks(workflowId: string, raw: unknown) {
  const q = finishedQuerySchema.parse(raw);
  const latest = latestInstances(workflowId);
  const text = q.q && `%${q.q.replace(/[\\%_]/g, '\\$&')}%`;
  const matches = and(
    notInArray(latest.status, OPEN),
    q.status && eq(latest.status, q.status),
    q.days ? gte(latest.updatedAt, new Date(Date.now() - q.days * 86_400_000)) : undefined,
    text
      ? or(
          dsql`${s.tasks.title} ILIKE ${text}`,
          dsql`${s.tasks.externalUrl} ILIKE ${text}`,
          dsql`${s.tasks.id}::text ILIKE ${text}`,
        )
      : undefined,
  );
  // Compared inside PostgreSQL: a JavaScript date would lose the microseconds and skip rows.
  const after = q.cursor
    ? dsql`(${latest.updatedAt}, ${latest.id}) < (SELECT c.updated_at, c.id
        FROM workflow_instances c WHERE c.id = ${q.cursor})`
    : undefined;
  const [[{ total }], rows] = await Promise.all([
    db
      .select({ total: count() })
      .from(latest)
      .innerJoin(s.tasks, eq(s.tasks.id, latest.taskId))
      .where(matches),
    db
      .select({
        id: latest.id,
        taskId: latest.taskId,
        title: s.tasks.title,
        externalUrl: s.tasks.externalUrl,
        status: latest.status,
        loops: latest.loops,
        runId: latest.currentRunId,
        finishedAt: latest.updatedAt,
      })
      .from(latest)
      .innerJoin(s.tasks, eq(s.tasks.id, latest.taskId))
      .where(and(matches, after))
      .orderBy(desc(latest.updatedAt), desc(latest.id))
      .limit(q.limit + 1),
  ]);
  const page = rows.slice(0, q.limit);
  const tries = page.length
    ? await db
        .select({ id: i.id, taskId: i.taskId, status: i.status, finishedAt: i.updatedAt })
        .from(i)
        .where(
          and(
            eq(i.workflowId, workflowId),
            inArray(
              i.taskId,
              page.map((x) => x.taskId),
            ),
          ),
        )
        .orderBy(desc(i.createdAt), desc(i.id))
    : [];
  return {
    total,
    tasks: page.map((x) => ({
      ...x,
      earlier: tries
        .filter((t) => t.taskId === x.taskId && t.id !== x.id)
        .map(({ taskId: _, ...t }) => t),
    })),
    nextCursor: rows.length > q.limit ? page.at(-1)!.id : null,
  };
}
