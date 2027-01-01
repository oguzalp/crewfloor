import { eq } from 'drizzle-orm';
import type { ExternalToolArgs } from '@crewfloor/shared/external-mcp';
import { db, sql } from '../../db.js';
import * as s from '../../schema.js';
import { NotFoundError } from '../../agents.js';
import { cancelRun, enqueueRun, resolveApproval } from '../../service.js';
import { startInstanceIn } from '../../workflows.js';
import { loadKillSwitch, lockWorkflows, pickAgent } from '../../workflow-steps.js';
import { reusedRequest } from './tasks.js';

type StartTask = ExternalToolArgs<'start_task'>;
/** What a token starts counts as started by the person it belongs to (#272). */
type Caller = { userId: string | null };

const runAgent = async (runId: string) =>
  (await db.select({ agentId: s.runs.agentId }).from(s.runs).where(eq(s.runs.id, runId)))[0];

/** An agent by id or name; otherwise the least busy agent with that role. */
async function chooseAgent(nameOrRole: string, projectId: string) {
  const [named] = await sql<{ id: string }[]>`SELECT id FROM agents
    WHERE archived_at IS NULL AND (id::text = ${nameOrRole} OR name = ${nameOrRole}) LIMIT 1`;
  if (named) return named.id;
  const picked = await sql.begin(async (tx) =>
    pickAgent(tx, nameOrRole, await loadKillSwitch(tx), projectId),
  );
  if (!picked) throw new NotFoundError(`No available agent or role named "${nameOrRole}"`);
  return picked.id;
}

/** A repeat must name the agent the first call got, by id, name or role. */
async function sameAgent(agentId: string | null, nameOrRole: string) {
  const [agent] = agentId
    ? await db
        .select({ name: s.agents.name, role: s.agents.role })
        .from(s.agents)
        .where(eq(s.agents.id, agentId))
    : [];
  if (!agent || ![agentId, agent.name, agent.role].includes(nameOrRole)) throw reusedRequest();
  return agentId!;
}

async function launchFor(a: StartTask) {
  const [task] = await db.select().from(s.tasks).where(eq(s.tasks.id, a.task_id));
  if (!task) throw new NotFoundError('Task not found');
  if (a.project_id) return { task, projectId: a.project_id };
  const projects = await db.select({ id: s.projects.id }).from(s.projects).limit(2);
  if (projects.length !== 1)
    throw new Error('project_id is required when there is not exactly one project');
  return { task, projectId: projects[0].id };
}

/**
 * enqueueRun() with `request_id` as run id and idempotency key. A repeat looks up the first run
 * before pickAgent(), so it cannot pick another agent; enqueueRun() refuses other arguments.
 */
export async function startTask(
  a: StartTask,
  token: Caller,
): Promise<{ run_id: string; status: string }> {
  const existing = await runAgent(a.request_id);
  const { task, projectId } = await launchFor(a);
  const agentId = existing
    ? await sameAgent(existing.agentId, a.agent_or_role)
    : await chooseAgent(a.agent_or_role, projectId);
  const prompt = a.prompt ?? `${task.title}\n\n${task.description}`.trim();
  try {
    const launch = { projectId, taskId: task.id, prompt, agentId };
    const run = await enqueueRun(launch, a.request_id, {}, token.userId);
    return { run_id: run.id, status: run.status };
  } catch (e) {
    // A concurrent first call won the insert: answer as a repeat of it.
    if (existing || !(await runAgent(a.request_id))) throw e;
    return startTask(a, token);
  }
}

/** POST /workflows/:id/instances with `request_id` as the instance id. */
export async function startWorkflow(a: ExternalToolArgs<'start_workflow'>, token: Caller) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [first] = await tx`SELECT workflow_id, task_id FROM workflow_instances
      WHERE id = ${a.request_id}`;
    if (first && (first.workflow_id !== a.workflow_id || first.task_id !== a.task_id))
      throw reusedRequest();
    if (!first) await startInstanceIn(tx, a.workflow_id, a.task_id, token.userId, a.request_id);
    const [row] = await tx`SELECT id AS instance_id, status, reason, current_run_id AS run_id
      FROM workflow_instances WHERE id = ${a.request_id}`;
    return row;
  });
}

export async function cancelExternalRun({ run_id }: ExternalToolArgs<'cancel_run'>) {
  return { run_id, outcome: await cancelRun(run_id) };
}

/** resolveApproval() without "always allow"; workflow and batch items follow their own path. */
export async function decideApproval(a: ExternalToolArgs<'decide_approval'>) {
  const [approval] = await db
    .select({ runId: s.approvals.runId })
    .from(s.approvals)
    .where(eq(s.approvals.id, a.approval_id));
  if (!approval) throw new NotFoundError('Approval not found');
  await resolveApproval(a.approval_id, a.decision);
  return { approval_id: a.approval_id, decision: a.decision, run_id: approval.runId };
}
