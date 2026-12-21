import { randomUUID } from 'node:crypto';
import { workflowApprovalSchema } from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { queueMerge } from './workflow-merge.js';
import { groupRunIds } from './workflow-parallel.js';
import { loadKillSwitch, lockWorkflows, setTaskStatus, startStep } from './workflow-steps.js';

/**
 * Answers a `workflow` inbox item. `start_step`: allow releases the queued run to dispatch, deny
 * cancels it and the instance (the task stays). After a stop: allow starts the step again with a
 * new run in the same worktree (a human decision, not a replay); deny stops the workflow.
 */
export async function resolveWorkflowApproval(
  id: string,
  decision: 'allow' | 'deny',
  decidedBy: string | null = null,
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
    const [inst] = await tx`SELECT id, task_id, status, current_run_id FROM workflow_instances
      WHERE id=${request.instanceId} FOR UPDATE`;
    const starting = request.action === 'start_step';
    const expected = starting ? ['running'] : ['waiting', 'escalated'];
    if (!inst || inst.current_run_id !== row.run_id || !expected.includes(inst.status))
      throw new ConflictError('The workflow has moved on; this request no longer applies');
    if (starting && (row.status !== 'queued' || row.reason !== 'confirm'))
      throw new ConflictError('Run is no longer waiting for confirmation');
    // Answer first: a started step locks the task, and its own approval_before item is new.
    await tx`UPDATE approvals SET decision=${decision}, decided_by=${decidedBy}, resolved_at=now() WHERE id=${id}`;
    if (decision === 'allow') {
      const [run] = await tx`SELECT input FROM runs WHERE id=${row.run_id}`;
      if (starting && run.input.merge) await queueMerge(tx, row.run_id, run.input.merge, true);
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
    const data = {
      approvalId: id,
      kind: 'workflow',
      decision,
      title: request.title,
      categories: [],
      remembered: [],
      agentId: row.agent_id,
      agentName: null,
    };
    await tx`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${row.run_id},${'approval:' + id},0,'approval_resolved',${tx.json(data)})
      ON CONFLICT DO NOTHING`;
  });
}
