import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { redact, type ChangesSentTo } from '@crewfloor/shared';
import { continueRun } from './continue-run.js';
import { sql } from './db.js';
import { postComment } from './task-comments.js';
import { groupRunIds } from './workflow-parallel.js';
import { lockWorkflows } from './workflow-steps.js';

type Target = { taskId: string | null; runId: string; name: string; version: number };
type Sent = { sentTo: ChangesSentTo; runId?: string; reason?: string };

const changesPrompt = (d: Target, note: string) =>
  `The user asked for changes to your deliverable "${d.name}" (version ${d.version}):\n\n${note}\n\n` +
  `Make the changes, then add the file again with the add_deliverable tool under the same name.`;

/**
 * #159: takes a "Request changes" note to the agent by continuing the session that made the file.
 * When that session cannot take it now, the note becomes a comment on the task and `reason` says
 * why; a run without a task keeps it on the file only.
 */
export async function sendChanges(d: Target, note: string): Promise<Sent> {
  let reason: string;
  try {
    const to = await sql.begin((tx) => runToContinue(tx, d));
    if ('runId' in to) {
      const next = await continueRun(to.runId, changesPrompt(d, note), randomUUID());
      return { sentTo: 'run', runId: next.id };
    }
    reason = to.reason;
  } catch (e) {
    reason = redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
  if (!d.taskId) return { sentTo: 'none', reason };
  await postComment(d.taskId, {
    id: randomUUID(),
    body: `Changes requested on **${d.name}** (version ${d.version}):\n\n${note}`,
  });
  return { sentTo: 'comment', reason };
}

/**
 * The run whose session takes the note: the newest one of the session that made the file, or in a
 * workflow the held step's run (its branch's run on a parallel step). A task with a live run or a
 * workflow that is past the step gets no second run beside it.
 */
async function runToContinue(
  tx: TransactionSql,
  d: Target,
): Promise<{ runId: string } | { reason: string }> {
  await lockWorkflows(tx);
  const [made] =
    await tx`SELECT session_id AS "sessionId", input->>'workflowInstanceId' AS "instanceId",
    input->>'stepId' AS "stepId" FROM runs WHERE id=${d.runId}`;
  if (!made?.sessionId) return { reason: 'This agent has no session that can continue' };
  const [live] = await tx`SELECT 1 FROM runs WHERE status NOT IN
    ('completed','failed','cancelled','interrupted') AND (session_id = ${made.sessionId}
      OR input->>'sessionId' = ${made.sessionId} OR task_id = ${d.taskId}::uuid) LIMIT 1`;
  if (live) return { reason: 'A run is still working on this' };
  const [flow] = d.taskId
    ? await tx`SELECT id, current_step_id AS "stepId", current_run_id AS "runId", reason
        FROM workflow_instances WHERE task_id=${d.taskId}
          AND status IN ('running','waiting','escalated')`
    : [];
  if (!flow) {
    const [newest] = await tx`SELECT id FROM runs WHERE session_id=${made.sessionId}
      ORDER BY created_at DESC LIMIT 1`;
    return { runId: newest!.id };
  }
  if (flow.reason !== 'deliverables' || made.instanceId !== flow.id || made.stepId !== flow.stepId)
    return { reason: "The task's workflow is at another step" };
  const [branch] = await tx`SELECT id FROM runs WHERE id IN ${tx(await groupRunIds(tx, flow.runId))}
    AND session_id=${made.sessionId} LIMIT 1`;
  const runId = (branch?.id ?? flow.runId) as string;
  if (runId !== flow.runId) {
    // #139: Continue rejoins a workflow on its current run, so the branch that made the file is it.
    await tx`UPDATE workflow_instances SET current_run_id=${runId} WHERE id=${flow.id}`;
    await tx`UPDATE approvals SET run_id=${runId} WHERE run_id=${flow.runId} AND decision IS NULL
      AND request->>'action'='deliverables'`;
  }
  return { runId };
}
