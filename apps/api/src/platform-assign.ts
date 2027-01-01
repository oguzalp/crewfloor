import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  assignTaskSchema,
  launchSchema,
  permissionsSchema,
  type AssignTask,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError, ForbiddenError } from './errors.js';
import { resolveLaunch } from './launch-agent.js';
import { askInbox } from './platform.js';
import type { PlatformRun } from './platform-token.js';
import { agentByName, loadKillSwitch, pickAgent } from './workflow-steps.js';

type Assigned = { status: 'assigned'; taskId: string; runId: string };

/**
 * `assign_task` (#47): files a local sub-task and queues a run on it for an agent, or for the
 * least busy agent of a role. Gated like an external action: the calling run's `external`
 * permission allows it, asks the inbox (the caller repeats the call until decided) or refuses.
 * The request id becomes the new run's id, so a repeated call never files a second task.
 */
export async function assignTask(
  run: PlatformRun,
  raw: unknown,
): Promise<Assigned | { status: 'pending' | 'denied' }> {
  const body = assignTaskSchema.parse(raw);
  const done = await sql.begin((tx) => assigned(tx, run, body.requestId));
  if (done) return done;
  const permissions = permissionsSchema.safeParse(
    (run.input as { permissions?: unknown }).permissions,
  );
  // A launch without an agent has no permissions: it asks, as provider requests do.
  const level = permissions.success ? permissions.data.external : 'ask';
  if (level === 'deny')
    throw new ForbiddenError(
      "This agent's permissions deny external actions, so it cannot assign tasks",
    );
  if (level === 'ask') {
    const decision = await askInbox(run, body.requestId, {
      toolName: 'mcp__crewfloor__assign_task',
      title: `Assign "${body.title}" to ${body.agentOrRole}`,
      input: body,
    });
    if (decision !== 'allow') return { status: decision ? 'denied' : 'pending' };
  }
  return sql.begin((tx) => createAssignment(tx, run, body));
}

/** The assignment this request id already made, scoped to the calling run. */
async function assigned(tx: TransactionSql, run: PlatformRun, requestId: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${'assign:' + requestId}))`;
  const [row] =
    await tx`SELECT task_id, input->>'assignedBy' AS by FROM runs WHERE id=${requestId}`;
  if (!row) return undefined;
  if (row.by !== run.id) throw new ConflictError('This request id is taken');
  return { status: 'assigned', taskId: row.task_id, runId: requestId } as Assigned;
}

async function createAssignment(tx: TransactionSql, run: PlatformRun, body: AssignTask) {
  const done = await assigned(tx, run, body.requestId);
  if (done) return done;
  const parentId = body.parentTaskId ?? run.taskId;
  if (body.parentTaskId) {
    const [ok] =
      await tx`SELECT 1 FROM tasks WHERE id=${body.parentTaskId} AND (id=${run.taskId} OR parent_id=${run.taskId})`;
    if (!ok)
      throw new ForbiddenError("A sub-task can only go under this run's task or its sub-tasks");
  }
  const agentId = await targetAgent(tx, body.agentOrRole, run.projectId);
  const [task] =
    await tx`INSERT INTO tasks(title,description,parent_id) VALUES(${body.title},${body.brief},${parentId}) RETURNING id`;
  const prompt = body.brief ? `${body.title}\n\n${body.brief}` : body.title;
  const { launch, carry } = await resolveLaunch(
    tx,
    launchSchema.parse({
      projectId: run.projectId,
      taskId: task.id,
      agentId,
      prompt,
      // #192: a brief written from outside text carries it on, so its limits go along.
      ...((run.input as { outsideText?: unknown }).outsideText ? { outsideText: true } : {}),
    }),
    { startedBy: run.startedBy },
  );
  const input = { ...launch, ...carry, assignedBy: run.id };
  await tx`INSERT INTO runs(id,project_id,task_id,provider,prompt,input,agent_id,started_by) VALUES(${body.requestId},${launch.projectId},${task.id},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId},${run.startedBy})`;
  return { status: 'assigned', taskId: task.id as string, runId: body.requestId } as Assigned;
}

/** An active agent by id, else the role's least busy agent that no kill switch holds, else by name. */
export async function targetAgent(tx: TransactionSql, agentOrRole: string, projectId: string) {
  if (z.guid().safeParse(agentOrRole).success) {
    const [agent] = await tx`SELECT id FROM agents WHERE id=${agentOrRole} AND archived_at IS NULL`;
    if (!agent) throw new NotFoundError('Agent not found');
    return agent.id as string;
  }
  const picked = await pickAgent(tx, agentOrRole, await loadKillSwitch(tx), projectId);
  const id = picked?.id ?? (await agentByName(tx, agentOrRole, projectId));
  if (!id)
    throw new ConflictError(
      `No active agent has the role or name "${agentOrRole}" in this project`,
    );
  return id;
}
