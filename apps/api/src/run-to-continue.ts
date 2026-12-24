import type { TransactionSql } from 'postgres';
import { groupRunIds } from './workflow-parallel.js';
import { lockWorkflows } from './workflow-steps.js';

/**
 * The run whose session takes a person's note on `runId` (#159, #177): the newest one of that
 * session, or in a workflow the run it is stopped on (its branch's run on a parallel step) when it
 * stopped for one of `reasons`. A task with a live run or a workflow that is past the step gets no
 * second run beside it: `reason` then says why.
 */
export async function runToContinue(
  tx: TransactionSql,
  d: { taskId: string | null; runId: string },
  reasons: string[],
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
  if (!reasons.includes(flow.reason) || made.instanceId !== flow.id || made.stepId !== flow.stepId)
    return { reason: "The task's workflow is at another step" };
  const [branch] = await tx`SELECT id FROM runs WHERE id IN ${tx(await groupRunIds(tx, flow.runId))}
    AND session_id=${made.sessionId} LIMIT 1`;
  const runId = (branch?.id ?? flow.runId) as string;
  if (runId !== flow.runId) {
    // The other branches' failure is what the workflow waits on; only held files may switch it.
    if (flow.reason !== 'deliverables')
      return { reason: "The task's workflow waits on another branch" };
    // #139: Continue rejoins a workflow on its current run, so the branch that made the file is it.
    await tx`UPDATE workflow_instances SET current_run_id=${runId} WHERE id=${flow.id}`;
    await tx`UPDATE approvals SET run_id=${runId} WHERE run_id=${flow.runId} AND decision IS NULL
      AND request->>'action'='deliverables'`;
  }
  return { runId };
}
