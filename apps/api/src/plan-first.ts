import { randomUUID } from 'node:crypto';
import { sql as dsql } from 'drizzle-orm';
import type { TransactionSql } from 'postgres';
import { planApprovalSchema, planTitle, type PlanApproval } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { continueRun } from './continue-run.js';
import { sql, type Tx } from './db.js';
import { recordResolved } from './deliverable-hold.js';
import { ConflictError } from './errors.js';
import { runToContinue } from './run-to-continue.js';
import { setTaskStatus } from './workflow-steps.js';

/**
 * #188: what a run that only plans leaves behind. The card asks about the newest plan its session
 * made, so a round that added no new version can still be answered. False when there is none.
 */
export async function askAboutPlan(tx: Tx, runId: string) {
  const [plan] = await tx.execute<{ id: string; name: string; version: number; agent: string }>(
    dsql`SELECT d.id, d.name, d.version, g.name AS agent
      FROM runs r JOIN deliverables d ON d.task_id = r.task_id JOIN runs m ON m.id = d.run_id
      LEFT JOIN agents g ON g.id = r.agent_id
      WHERE r.id = ${runId} AND m.input->>'planFirst' = 'true'
        AND (m.id = r.id OR m.session_id = r.session_id)
      ORDER BY d.created_at DESC LIMIT 1`,
  );
  if (!plan) return false;
  const request: PlanApproval = {
    kind: 'plan',
    title: planTitle(plan.agent),
    deliverableId: plan.id,
    name: plan.name,
    version: plan.version,
  };
  await tx.execute(dsql`INSERT INTO approvals(id,run_id,request)
    VALUES(${randomUUID()},${runId},${JSON.stringify(request)}::jsonb)`);
  return true;
}

/** The open card that asks about this file, if any. */
export const openPlanCard = (deliverableId: string) =>
  sql<{ id: string }[]>`SELECT id FROM approvals WHERE decision IS NULL
    AND request->>'kind' = 'plan' AND request->>'deliverableId' = ${deliverableId}`;

const approvedPrompt = (r: PlanApproval) =>
  `The user approved your plan "${r.name}" (version ${r.version}). Carry it out now, with your ` +
  `normal permissions. Say so when you have to depart from it.`;

type Row = {
  request: unknown;
  decision: string | null;
  run_id: string;
  task_id: string;
  agent_id: string | null;
  started_by: string | null;
};
const lockCard = async (tx: TransactionSql, id: string) => {
  const [row] = await tx<
    Row[]
  >`SELECT a.request, a.decision, a.run_id, r.task_id, r.agent_id, r.started_by
    FROM approvals a JOIN runs r ON r.id = a.run_id WHERE a.id=${id} FOR UPDATE OF a`;
  if (!row) throw new NotFoundError('Approval not found');
  return { ...row, plan: planApprovalSchema.parse(row.request) };
};

/**
 * Allow continues the plan's session with the agent's own permissions; deny starts nothing and
 * puts the task back. The new run has the card's id, so a second click finds the first one's run.
 * When the session cannot continue, the error reaches the person and the card stays open.
 */
export async function resolvePlanApproval(
  id: string,
  decision: 'allow' | 'deny',
  decidedBy: string | null = null,
) {
  await sql.begin(async (tx) => {
    const { plan, ...row } = await lockCard(tx, id);
    if (row.decision) {
      if (row.decision !== decision) throw new Error('Approval already resolved');
      return;
    }
    if (decision === 'allow') await startApproved(id, row, plan);
    await tx`UPDATE approvals SET decision=${decision}, decided_by=${decidedBy}, resolved_at=now() WHERE id=${id}`;
    await tx`UPDATE deliverables SET state=${decision === 'allow' ? 'approved' : 'changes_requested'},
      note=${decision === 'allow' ? null : 'Dismissed: nothing was started.'},
      decided_by=${decidedBy}, decided_at=now() WHERE id=${plan.deliverableId}`;
    if (decision === 'deny') await putTaskBack(tx, row.task_id);
    await recordResolved(tx, row.run_id, id, decision, plan.title, row.agent_id, 'plan');
  });
}

/** Only a task that still waits on this plan; one a person moved or runs again stays as it is. */
async function putTaskBack(tx: TransactionSql, taskId: string) {
  const [waiting] = await tx`SELECT 1 FROM tasks t WHERE t.id=${taskId} AND t.status='in_progress'
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id
      AND r.status IN ('queued','dispatching','running','waiting_approval'))`;
  if (waiting) await setTaskStatus(tx, taskId, 'new');
}

// In transactions of its own: the card's lock is all the caller holds, and nothing here takes it.
async function startApproved(id: string, row: Row, plan: PlanApproval) {
  // Started before, but the answer was not saved.
  const [started] = await sql`SELECT 1 FROM runs WHERE id=${id}`;
  if (started) return;
  const to = await sql.begin((t) =>
    runToContinue(t, { taskId: row.task_id, runId: row.run_id }, []),
  );
  if (!('runId' in to)) throw new ConflictError(`${to.reason}; the plan waits`);
  // Approving is not starting: the work stays with the person who asked for the plan (#272).
  await continueRun(to.runId, approvedPrompt(plan), id, row.started_by, { planFirst: undefined });
}
