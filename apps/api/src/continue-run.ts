import { eq } from 'drizzle-orm';
import { terminal, type Runtime } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { ceoChatInput } from './ceo-context.js';
import { getConversationRow, parentSkillsSchema } from './conversations.js';
import { db, sql } from './db.js';
import type { Starter } from './own-sign-in.js';
import { enqueueRun } from './service.js';
import { continueInWorkflow, workflowToContinue } from './workflows.js';
import * as s from './schema.js';

/** Continues a finished managed session with a new prompt; `key` makes a repeat return the same run. */
export async function continueRun(
  id: string,
  typed: string,
  key: string,
  startedBy: Starter = null,
  // #188: the approved plan's run drops `planFirst`; any other continue keeps planning.
  over: { planFirst?: undefined } = {},
) {
  const [run] = await db.select().from(s.runs).where(eq(s.runs.id, id));
  if (!run) throw new NotFoundError('Run not found');
  if (!terminal(run.status) || !run.sessionId || !run.worktree)
    throw new Error('Only a finished managed session can continue');
  // The continuation shares the parent's worktree, so it must install the same skill files.
  const { skills } = parentSkillsSchema.parse(run.input);
  // A continue of the run a workflow stopped on is that step again: its answer moves the workflow.
  const flow = await workflowToContinue(id);
  const prompt = flow?.reportLine ? `${typed}\n\n${flow.reportLine}` : typed;
  const chat = run.conversationId ? await getConversationRow(run.conversationId) : null;
  const next = await enqueueRun(
    { ...(run.input as object), prompt, ...over },
    key,
    // A continue of a chat run joins the same conversation (#122).
    {
      ...(chat ? await ceoChatInput(chat, typed, run.provider as Runtime) : {}),
      sessionId: run.sessionId,
      worktree: run.worktree,
      skills,
      conversationId: run.conversationId,
      ...(flow
        ? {
            workflowInstanceId: flow.instanceId,
            stepId: flow.stepId,
            ...(flow.unattended ? { unattended: true } : {}),
          }
        : {}),
    },
    startedBy,
  );
  // #188: another round of planning ends in a new card.
  if (next.id !== id && !('planFirst' in over))
    await sql`UPDATE approvals SET decision='expired', resolved_at=now()
      WHERE run_id=${id} AND decision IS NULL AND request->>'kind'='plan'`;
  if (flow) await continueInWorkflow(id, next.id, flow);
  return next;
}
