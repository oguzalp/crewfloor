import type { TransactionSql } from 'postgres';
import { workflowApprovalSchema } from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { pendingDeliverables, recordResolved } from './deliverable-hold.js';
import { ConflictError } from './errors.js';
import { queueMerge } from './workflow-merge.js';
import { queueOpenPull } from './workflow-open-pull.js';
import { sendBack } from './workflow-send-back.js';
import { groupRunIds } from './workflow-parallel.js';
import { loadKillSwitch, lockWorkflows, setTaskStatus, startStep } from './workflow-steps.js';

/**
 * Answers a `workflow` inbox item. `start_step`: allow releases the queued run to dispatch, deny
 * cancels it and the instance (the task stays). After a stop: allow starts the step again with a
 * new run in the same worktree (a human decision, not a replay); deny stops the workflow.
 * `deliverables` (#159) is answered by approving the files; allow only runs the step again after
 * a person asked for changes that its session could not take.
 */
export async function resolveWorkflowApproval(
  id: string,
  decision: 'allow' | 'deny',
  decidedBy: string | null = null,
  // #178: with `deny`: do not merge, send the pull request back to the step before.
  back = false,
) {
  await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [row] = await tx`SELECT a.request, a.decision, a.run_id, r.status, r.reason, r.agent_id
      FROM approvals a JOIN runs r ON r.id = a.run_id WHERE a.id=${id} FOR UPDATE OF a, r`;
    if (!row) throw new NotFoundError('Approval not found');
    if (row.decision) {
      if (row.decision !== decision) throw new Error('Approval already resolved');
      return;
    }
    const request = workflowApprovalSchema.parse(row.request);
    const [inst] = await tx`SELECT id, task_id, status, current_run_id, current_step_id
      FROM workflow_instances WHERE id=${request.instanceId} FOR UPDATE`;
    const starting = request.action === 'start_step';
    const expected = starting ? ['running'] : ['waiting', 'escalated'];
    if (!inst || inst.current_run_id !== row.run_id || !expected.includes(inst.status))
      throw new ConflictError('The workflow has moved on; this request no longer applies');
    if (starting && (row.status !== 'queued' || row.reason !== 'confirm'))
      throw new ConflictError('Run is no longer waiting for confirmation');
    if (back && (decision !== 'deny' || !request.sendBackTo))
      throw new ConflictError('This step has no way back');
    if (request.action === 'deliverables' && decision === 'allow')
      await assertStepCanRunAgain(tx, inst.id, inst.current_step_id);
    // Answer first: a started step locks the task, and its own approval_before item is new.
    await tx`UPDATE approvals SET decision=${decision}, decided_by=${decidedBy}, resolved_at=now() WHERE id=${id}`;
    if (back) await sendBack(tx, inst.id, starting);
    else if (decision === 'allow') {
      const [run] = await tx`SELECT input FROM runs WHERE id=${row.run_id}`;
      if (starting && run.input.merge) await queueMerge(tx, row.run_id, run.input.merge, true);
      else if (starting && run.input.openPull)
        await queueOpenPull(tx, row.run_id, run.input.openPull);
      else if (starting)
        // #139: one card starts every branch run of a parallel step.
        await tx`UPDATE runs SET reason=NULL, updated_at=now()
          WHERE id IN ${tx(await groupRunIds(tx, row.run_id))} AND status='queued' AND reason='confirm'`;
      else await startStep(tx, inst.id, await loadKillSwitch(tx), true);
    } else {
      if (starting)
        await tx`UPDATE runs SET status='cancelled', reason=NULL, updated_at=now()
          WHERE id IN ${tx(await groupRunIds(tx, row.run_id))} AND status='queued'`;
      await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${inst.id}`;
      if (!starting) await setTaskStatus(tx, inst.task_id, 'blocked');
    }
    const title = back ? `${request.title} (sent back to ${request.sendBackTo})` : request.title;
    await recordResolved(tx, row.run_id, id, decision, title, row.agent_id);
  });
}

async function assertStepCanRunAgain(tx: TransactionSql, instanceId: string, stepId: string) {
  const [step] = await tx`SELECT target_kind FROM workflow_steps WHERE id=${stepId}`;
  if (step?.target_kind === 'parallel')
    throw new ConflictError(
      'A parallel step cannot run again as a whole: approve its deliverables or stop the workflow',
    );
  const pending = await pendingDeliverables(tx, instanceId, stepId);
  if (!pending.some((d) => d.state === 'changes_requested'))
    throw new ConflictError(
      'Approve each deliverable, or request changes first and then run the step again',
    );
}
