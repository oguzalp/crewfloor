import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { NextStep, Outcome, Transition } from '@crewfloor/shared';
import { askInbox } from './workflow-steps.js';

/**
 * #159: a step with `deliverables` in its `review_if` stays the instance's current step until a
 * person approved every file its runs added. The instance waits with reason `deliverables`; the
 * last approval sets it running again and the next tick moves it on as if its run had just ended.
 */
type Pending = { name: string; version: number; runId: string; state: string };

/** The newest version of each file this step's runs added that is not approved. */
export const pendingDeliverables = (tx: TransactionSql, instanceId: string, stepId: string) =>
  tx<Pending[]>`SELECT d.name, d.version, d.run_id AS "runId", d.state
    FROM deliverables d JOIN runs r ON r.id = d.run_id
    WHERE r.input->>'workflowInstanceId' = ${instanceId} AND r.input->>'stepId' = ${stepId}
      AND d.state <> 'approved'
      AND NOT EXISTS (SELECT 1 FROM deliverables n
        WHERE n.task_id = d.task_id AND n.name = d.name AND n.version > d.version)
    ORDER BY d.name`;

/** Holds the step that would go on or end the workflow; false when nothing waits for a person. */
export async function holdForDeliverables(
  tx: TransactionSql,
  instanceId: string,
  stepId: string,
  transition: Transition | null,
  next: NextStep,
  outcome: Outcome | null,
) {
  if (!transition?.review_if?.includes('deliverables')) return false;
  if (!['step', 'end'].includes(next.kind) || (outcome && outcome !== 'success')) return false;
  const pending = await pendingDeliverables(tx, instanceId, stepId);
  if (!pending.length) return false;
  const [inst] = await tx`UPDATE workflow_instances i SET status='waiting', reason='deliverables',
      error=NULL, updated_at=now() FROM workflow_steps s, tasks t
    WHERE i.id=${instanceId} AND s.id=i.current_step_id AND t.id=i.task_id
    RETURNING i.current_run_id AS "runId", s.name AS "stepName", t.title AS "taskTitle"`;
  await askInbox(tx, inst.runId, {
    action: 'deliverables',
    instanceId,
    stepName: inst.stepName,
    taskTitle: inst.taskTitle,
    reason: 'deliverables',
    title: `Review ${pending.length} ${pending.length === 1 ? 'deliverable' : 'deliverables'} from ${inst.stepName}`,
    deliverables: pending.map(({ name, version, runId }) => ({ name, version, runId })),
  });
  return true;
}

/** After an approval (workflow lock held): goes on when the held step has nothing left to approve. */
export async function releaseHold(tx: TransactionSql, taskId: string, decidedBy: string | null) {
  const [inst] = await tx`SELECT id, current_step_id, current_run_id FROM workflow_instances
    WHERE task_id=${taskId} AND status='waiting' AND reason='deliverables' FOR UPDATE`;
  if (!inst || (await pendingDeliverables(tx, inst.id, inst.current_step_id)).length) return false;
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, updated_at=now()
    WHERE id=${inst.id}`;
  const items = await tx`UPDATE approvals SET decision='allow', decided_by=${decidedBy},
    resolved_at=now() WHERE run_id=${inst.current_run_id} AND decision IS NULL
      AND request->>'action'='deliverables' RETURNING id, request->>'title' AS title`;
  for (const item of items)
    await recordResolved(tx, inst.current_run_id, item.id, 'allow', item.title, null);
  return true;
}

/** The feed line of an answered `workflow` or `plan` inbox item. */
export async function recordResolved(
  tx: TransactionSql,
  runId: string,
  approvalId: string,
  decision: 'allow' | 'deny',
  title: string,
  agentId: string | null,
  kind: 'workflow' | 'plan' = 'workflow',
) {
  const data = {
    approvalId,
    kind,
    decision,
    title,
    categories: [],
    remembered: [],
    agentId,
    agentName: null,
  };
  await tx`INSERT INTO events(id,run_id,source_id,sequence,type,data)
    VALUES(${randomUUID()},${runId},${'approval:' + approvalId},0,'approval_resolved',${tx.json(data)})
    ON CONFLICT DO NOTHING`;
}
