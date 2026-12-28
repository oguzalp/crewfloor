import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, sql as dsql } from 'drizzle-orm';
import { workflowSchema, type WorkflowInput } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { assertProjectActive } from './project-archive.js';
import { cancelInstance, countMatching, startInstance } from './workflows.js';
import { cancelRun } from './service.js';

const OPEN = ['running', 'waiting', 'escalated'];

export async function getWorkflow(id: string) {
  const [workflow] = await db.select().from(s.workflows).where(eq(s.workflows.id, id));
  if (!workflow) throw new NotFoundError('Workflow not found');
  const steps = await db
    .select()
    .from(s.workflowSteps)
    .where(eq(s.workflowSteps.workflowId, id))
    .orderBy(asc(s.workflowSteps.position));
  return {
    ...workflow,
    steps: steps.map(({ canvasX, canvasY, ...step }) => ({
      ...step,
      canvas: canvasX === null || canvasY === null ? null : { x: canvasX, y: canvasY },
    })),
  };
}

/** Plain 400s instead of foreign-key 500s; a fixed agent must be active when the workflow is saved. */
async function assertReferences(tx: Tx, input: WorkflowInput) {
  const [project] = await tx
    .select({ id: s.projects.id })
    .from(s.projects)
    .where(eq(s.projects.id, input.projectId));
  if (!project) throw new Error('Project not found');
  const sourceId = input.trigger?.sourceId;
  if (sourceId) {
    const [source] = await tx
      .select({ id: s.taskSources.id })
      .from(s.taskSources)
      .where(eq(s.taskSources.id, sourceId));
    if (!source) throw new Error('Task source not found');
  }
  for (const step of input.steps.filter((x) => x.targetKind === 'agent')) {
    const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, step.target));
    if (!agent || agent.archivedAt) throw new Error(`Step "${step.name}": agent not found`);
  }
  for (const step of input.steps.filter((x) => x.targetKind === 'parallel'))
    for (const branch of (step.branches ?? []).filter((x) => x.targetKind === 'agent')) {
      const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, branch.target));
      if (!agent || agent.archivedAt)
        throw new Error(`Step "${step.name}", branch "${branch.name}": agent not found`);
    }
}

/**
 * Steps keep their id, so history (instances, hand-offs) keeps pointing at them: a step that
 * carries an `id` is matched by it (a rename, #133), any other by name among the rest. Names and
 * positions are moved out of the way first, so a reorder or swapped names never trip the UNIQUE
 * constraints on (workflow_id, position) and (workflow_id, name).
 */
async function saveSteps(tx: Tx, workflowId: string, steps: WorkflowInput['steps']) {
  const existing = await tx
    .select({ id: s.workflowSteps.id, name: s.workflowSteps.name })
    .from(s.workflowSteps)
    .where(eq(s.workflowSteps.workflowId, workflowId));
  const ids = resolveStepIds(existing, steps);
  const kept = new Set(ids.filter(Boolean));
  const removed = existing.filter((x) => !kept.has(x.id));
  if (removed.length) {
    const gone = removed.map((x) => x.id);
    const used =
      await tx.execute(dsql`SELECT 1 FROM workflow_instances WHERE current_step_id IN ${gone}
      UNION ALL SELECT 1 FROM handoffs WHERE to_step_id IN ${gone} LIMIT 1`);
    if (used.length)
      throw new ConflictError(
        `Step ${removed.map((x) => `"${x.name}"`).join(', ')} has history; keep it or create a new workflow`,
      );
    await tx.delete(s.workflowSteps).where(inArray(s.workflowSteps.id, gone));
  }
  await tx
    .update(s.workflowSteps)
    .set({
      position: dsql`-${s.workflowSteps.position} - 1`,
      name: dsql`${s.workflowSteps.id}::text`,
    })
    .where(eq(s.workflowSteps.workflowId, workflowId));
  for (const [position, { id: _id, canvas, ...step }] of steps.entries()) {
    const row = {
      ...step,
      branches: step.targetKind === 'parallel' ? (step.branches ?? null) : null,
      position,
      canvasX: canvas?.x ?? null,
      canvasY: canvas?.y ?? null,
    };
    const id = ids[position];
    if (id) await tx.update(s.workflowSteps).set(row).where(eq(s.workflowSteps.id, id));
    else await tx.insert(s.workflowSteps).values({ ...row, workflowId });
  }
}

/**
 * The stored id each submitted step updates, or null for a new step. An id must belong to this
 * workflow; a step without one takes the stored step of its name, unless another step claimed it.
 */
export function resolveStepIds(
  existing: { id: string; name: string }[],
  steps: { id?: string; name: string }[],
) {
  const known = new Set(existing.map((x) => x.id));
  for (const step of steps)
    if (step.id && !known.has(step.id)) throw new Error(`Step "${step.name}": unknown step id`);
  const claimed = new Set(steps.flatMap((x) => (x.id ? [x.id] : [])));
  const byName = new Map(existing.filter((x) => !claimed.has(x.id)).map((x) => [x.name, x.id]));
  return steps.map((step) => step.id ?? byName.get(step.name) ?? null);
}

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

async function openInstances(tx: Tx, workflowId: string) {
  return tx
    .select({ id: s.workflowInstances.id })
    .from(s.workflowInstances)
    .where(
      and(
        eq(s.workflowInstances.workflowId, workflowId),
        inArray(s.workflowInstances.status, OPEN),
      ),
    )
    .limit(1);
}

export async function insertWorkflow(tx: Tx, raw: unknown) {
  const { steps, ...fields } = workflowSchema.parse(raw);
  await assertReferences(tx, { ...fields, steps });
  const [row] = await tx.insert(s.workflows).values(fields).returning({ id: s.workflows.id });
  await saveSteps(tx, row.id, steps);
  return row.id;
}
export const createWorkflow = async (raw: unknown) =>
  getWorkflow(await db.transaction((tx) => insertWorkflow(tx, raw)));

/** Full replace; refused while an instance is open so a running task never sees its steps change. */
export async function updateWorkflow(id: string, raw: unknown) {
  const { steps, ...fields } = workflowSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(s.workflows).where(eq(s.workflows.id, id)).for('update');
    if (!row) throw new NotFoundError('Workflow not found');
    if ((await openInstances(tx, id)).length)
      throw new ConflictError('A task is running this workflow; wait for it or stop it first');
    if (row.archivedAt && fields.enabled)
      throw new ConflictError('Restore this workflow before enabling it');
    await assertReferences(tx, { ...fields, steps });
    await tx
      .update(s.workflows)
      // #222: once a person edits it, it is an ordinary workflow of the project.
      .set({ ...fields, singleAgentId: null, updatedAt: new Date() })
      .where(eq(s.workflows.id, id));
    await saveSteps(tx, id, steps);
  });
  return getWorkflow(id);
}

/** Hand-offs are history (Activity, metrics): a workflow that ever ran is disabled, not deleted. */
export async function deleteWorkflow(id: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(s.workflows).where(eq(s.workflows.id, id)).for('update');
    if (!row) throw new NotFoundError('Workflow not found');
    const [ran] = await tx
      .select({ status: s.workflowInstances.status })
      .from(s.workflowInstances)
      .where(eq(s.workflowInstances.workflowId, id))
      .orderBy(dsql`${s.workflowInstances.status} IN ('running','waiting','escalated') DESC`)
      .limit(1);
    if (ran)
      throw new ConflictError(
        OPEN.includes(ran.status)
          ? 'A task is running this workflow; wait for it or stop it first'
          : 'This workflow has run before and keeps its history; archive it instead',
      );
    await tx.delete(s.workflows).where(eq(s.workflows.id, id));
  });
}

async function setEnabled(id: string, enabled: boolean) {
  if (enabled) {
    const [project] = await db
      .select({ archivedAt: s.projects.archivedAt, folderStatus: s.projects.folderStatus })
      .from(s.workflows)
      .innerJoin(s.projects, eq(s.projects.id, s.workflows.projectId))
      .where(eq(s.workflows.id, id));
    assertProjectActive(project);
  }
  const [row] = await db
    .update(s.workflows)
    .set({ enabled, updatedAt: new Date() })
    .where(and(eq(s.workflows.id, id), enabled ? isNull(s.workflows.archivedAt) : undefined))
    .returning({ id: s.workflows.id });
  if (row) return;
  await getWorkflow(id);
  throw new ConflictError('Restore this workflow before enabling it');
}

/**
 * Archive (#285): a workflow with history is turned off and listed apart, so it never picks up a
 * task; its instances stay. Refused while an instance is open. Restoring leaves it off.
 */
export async function setArchived(id: string, archived: boolean) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(s.workflows).where(eq(s.workflows.id, id)).for('update');
    if (!row) throw new NotFoundError('Workflow not found');
    if (archived && (await openInstances(tx, id)).length)
      throw new ConflictError('A task is running this workflow; wait for it or stop it first');
    await tx
      .update(s.workflows)
      .set({
        archivedAt: archived ? (row.archivedAt ?? new Date()) : null,
        ...(archived ? { enabled: false } : {}),
        updatedAt: new Date(),
      })
      .where(eq(s.workflows.id, id));
  });
}

export const workflowRoutes = Router();
const uuid = (raw: string) => z.guid().parse(raw);

workflowRoutes.get('/workflows', async (_req, res) => {
  const rows = await db.select({ id: s.workflows.id }).from(s.workflows).orderBy(s.workflows.name);
  res.json(await Promise.all(rows.map((x) => getWorkflow(x.id))));
});
workflowRoutes.post('/workflows', async (req, res) => {
  res.status(201).json(await createWorkflow(req.body));
});
workflowRoutes.get('/workflows/:id', async (req, res) => {
  res.json(await getWorkflow(uuid(req.params.id)));
});
workflowRoutes.put('/workflows/:id', async (req, res) => {
  res.json(await updateWorkflow(uuid(req.params.id), req.body));
});
workflowRoutes.delete('/workflows/:id', async (req, res) => {
  await deleteWorkflow(uuid(req.params.id));
  res.json({ ok: true });
});
workflowRoutes.post('/workflows/:id/archive', async (req, res) => {
  await setArchived(uuid(req.params.id), true);
  res.json({ ok: true });
});
workflowRoutes.post('/workflows/:id/unarchive', async (req, res) => {
  await setArchived(uuid(req.params.id), false);
  res.json({ ok: true });
});
// `matching` = tasks the trigger picks up now, existing ones included (decision 5).
workflowRoutes.post('/workflows/:id/enable', async (req, res) => {
  const id = uuid(req.params.id);
  await setEnabled(id, true);
  res.json({ ok: true, matching: await countMatching(id) });
});
workflowRoutes.post('/workflows/:id/disable', async (req, res) => {
  await setEnabled(uuid(req.params.id), false);
  res.json({ ok: true });
});
workflowRoutes.get('/workflows/:id/instances', async (req, res) => {
  const id = uuid(req.params.id);
  await getWorkflow(id);
  const instances = await db
    .select()
    .from(s.workflowInstances)
    .where(eq(s.workflowInstances.workflowId, id))
    .orderBy(asc(s.workflowInstances.createdAt));
  const handoffs = instances.length
    ? await db
        .select()
        .from(s.handoffs)
        .where(
          inArray(
            s.handoffs.instanceId,
            instances.map((x) => x.id),
          ),
        )
        .orderBy(asc(s.handoffs.createdAt))
    : [];
  const branches = await currentBranches(instances.map((x) => x.id));
  res.json(
    instances.map((x) => ({
      ...x,
      handoffs: handoffs.filter((h) => h.instanceId === x.id),
      // #139: the branch runs of the current visit when the instance is on a parallel step.
      branches: branches.filter((b) => b.instanceId === x.id).map(({ instanceId: _, ...b }) => b),
    })),
  );
});
workflowRoutes.post('/workflows/:id/instances', async (req, res) => {
  const { taskId } = z.object({ taskId: z.guid() }).parse(req.body);
  res.status(201).json(await startInstance(uuid(req.params.id), taskId));
});
// The step run is cancelled after the instance, so its end can never advance the workflow.
workflowRoutes.post('/workflows/:id/instances/:iid/cancel', async (req, res) => {
  const [current, ...branches] = await cancelInstance(uuid(req.params.id), uuid(req.params.iid));
  const run = current ? await cancelRun(current) : null;
  // #139: the other branches of a parallel step stop too.
  for (const id of branches) await cancelRun(id);
  res.json({ ok: true, run });
});
