import { Router } from 'express';
import type { PendingQuery, Row } from 'postgres';
import { z } from 'zod';
import { deliverableDecisionSchema, isInlineImage, type Deliverable } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { sql } from './db.js';
import { sendChanges } from './deliverable-changes.js';
import { releaseHold } from './deliverable-hold.js';
import { ConflictError } from './errors.js';
import { openPlanCard, resolvePlanApproval } from './plan-first.js';
import { lockWorkflows } from './workflow-steps.js';

/** #159: files agents handed over: listing, opening and deciding. */

/** Whether a newer version of `d` exists on its task, or on its run when it has no task. */
const superseded = () => sql`EXISTS (SELECT 1 FROM deliverables n WHERE n.name = d.name
  AND n.version > d.version AND (n.task_id = d.task_id
    OR d.task_id IS NULL AND n.task_id IS NULL AND n.run_id = d.run_id))`;

/** Newest version first within a name; `content` is never selected here. */
const list = (where: PendingQuery<Row[]>) => sql<Deliverable[]>`
  SELECT d.id, d.task_id AS "taskId", d.run_id AS "runId", d.name, d.version, d.title, d.mime,
    d.size, coalesce(r.input->>'planFirst' = 'true', false) AS plan, d.state, d.note, a.name AS "agentName", u.username AS "decidedBy",
    d.decided_at AS "decidedAt", d.created_at AS "createdAt", NOT ${superseded()} AS latest
  FROM deliverables d JOIN runs r ON r.id = d.run_id
  LEFT JOIN agents a ON a.id = r.agent_id LEFT JOIN users u ON u.id = d.decided_by
  WHERE ${where} ORDER BY d.name, d.version DESC`;

export const runDeliverables = (runId: string) => list(sql`d.run_id = ${runId}`);

/** The task's files, and whether an open workflow (not the person) will finish the task. */
async function taskDeliverables(taskId: string) {
  const [items, [open]] = await Promise.all([
    list(sql`d.task_id = ${taskId}`),
    sql`SELECT 1 FROM workflow_instances WHERE task_id = ${taskId}
      AND status IN ('running','waiting','escalated') LIMIT 1`,
  ]);
  return { items, workflowOpen: !!open };
}

/**
 * A person's answer to the newest version. An approval lets a workflow step that waits on its
 * files go on; requested changes go to the agent (`sendChanges`). It never finishes the task.
 */
export async function decideDeliverable(id: string, raw: unknown, userId: string | null) {
  const body = deliverableDecisionSchema.parse(raw);
  const approve = body.decision === 'approve';
  // #188: approving a plan that waits is its card's answer, wherever it is given.
  const [card] = approve ? await openPlanCard(id) : [];
  if (card) {
    await resolvePlanApproval(card.id, 'allow', userId);
    return { state: 'approved' as const, runId: card.id };
  }
  const row = await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [found] = await tx`SELECT d.id, d.task_id AS "taskId", d.run_id AS "runId", d.name,
      d.version, d.state, ${superseded()} AS old FROM deliverables d WHERE d.id=${id} FOR UPDATE OF d`;
    if (!found) throw new NotFoundError('Deliverable not found');
    if (found.old) throw new ConflictError('A newer version of this file exists; review that one');
    if (approve && found.state === 'approved') return found;
    await tx`UPDATE deliverables SET state=${approve ? 'approved' : 'changes_requested'},
      note=${approve ? null : body.note}, decided_by=${userId}, decided_at=now() WHERE id=${id}`;
    if (approve && found.taskId) await releaseHold(tx, found.taskId, userId);
    return found;
  });
  if (body.decision === 'approve') return { state: 'approved' as const };
  const sent = await sendChanges(
    { taskId: row.taskId, runId: row.runId, name: row.name, version: row.version },
    body.note,
    userId,
  );
  return { state: 'changes_requested' as const, ...sent };
}

const uuid = (v: unknown) => z.guid().parse(v);
export const deliverableRoutes = Router();
deliverableRoutes.get('/tasks/:id/deliverables', async (req, res) => {
  res.json(await taskDeliverables(uuid(req.params.id)));
});
// Agents write these bytes, so nothing but the four image types is ever shown by the browser:
// every other file is an attachment, and the sandbox stops one that is opened anyway.
deliverableRoutes.get('/deliverables/:id/content', async (req, res) => {
  const [file] = await sql`SELECT name, mime, content FROM deliverables
    WHERE id=${uuid(req.params.id)}`;
  if (!file) throw new NotFoundError('Deliverable not found');
  if (isInlineImage(file.mime)) res.type(file.mime);
  else res.attachment(file.name).type('application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.send(file.content);
});
deliverableRoutes.post('/deliverables/:id/decision', async (req, res) => {
  res.json(await decideDeliverable(uuid(req.params.id), req.body, req.user?.id ?? null));
});
