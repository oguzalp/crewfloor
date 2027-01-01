import type { TransactionSql } from 'postgres';
import { transitionSchema, type MergeCommand } from '@crewfloor/shared';
import { ConflictError } from './errors.js';
import { queueFeedback } from './workflow-merge.js';
import { recordHandoff, type Instance } from './workflow-steps.js';

/**
 * #178: **Send back** on a merge step's card. The runner reads what the pull request needs and
 * ends the merge run with it, so the workflow takes the step's way back like after a refused
 * merge. "Merge PR #n?" uses the run that waits for the answer; after a failed merge a new one is
 * made, because a finished run never changes.
 */
export async function sendBack(tx: TransactionSql, instanceId: string, starting: boolean) {
  const [inst] = await tx<Instance[]>`SELECT * FROM workflow_instances WHERE id=${instanceId}`;
  const [step] = await tx`SELECT id, name, target_kind, transition FROM workflow_steps
    WHERE id=${inst.current_step_id}`;
  const [run] = await tx`SELECT id, project_id, input FROM runs WHERE id=${inst.current_run_id}`;
  const merge = run?.input.merge as Omit<MergeCommand, 'runId' | 'trustHead'> | undefined;
  const route = step.target_kind === 'merge_gate' && transitionSchema.parse(step.transition);
  if (!merge || !route || !route.on_needs_work)
    throw new ConflictError('This step has no way back; edit the workflow to add one');
  let runId = run.id as string;
  if (!starting) {
    const [next] =
      await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,status,started_by)
      VALUES(${run.project_id},${inst.task_id},'claude',${`Send back pull request #${merge.number}`},
        ${tx.json(run.input)},'queued',${inst.started_by}) RETURNING id`;
    runId = next.id;
    await recordHandoff(tx, inst, { id: step.id, name: step.name }, runId, null, 'fixed');
    await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL, retry_at=NULL,
      checks_deadline=NULL, current_run_id=${runId}, updated_at=now() WHERE id=${inst.id}`;
  }
  await queueFeedback(tx, runId, merge);
}
