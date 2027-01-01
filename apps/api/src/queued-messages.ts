import { Router } from 'express';
import { z } from 'zod';
import type { TransactionSql } from 'postgres';
import { conversationMessageSchema, redact, terminal, type QueuedMessage } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { continueRun } from './continue-run.js';
import { sendMessage } from './conversations.js';
import { sql } from './db.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { runToContinue } from './run-to-continue.js';
import { CONTINUABLE_REASONS } from './workflows.js';

type RunState = {
  status: string;
  provider: string;
  conversationId: string | null;
  taskId: string | null;
  merge: boolean;
  openPull: boolean;
  branch: boolean;
};
type Message = {
  id: string;
  prompt: string;
  model: string | null;
  effort: string | null;
  sentBy: string | null;
};

/** Why a working run takes no message, or null. An ended run takes a follow-up instead. */
function blocked(run: RunState) {
  if (run.merge) return 'A merge step takes no messages';
  if (run.openPull) return 'A step that opens a pull request takes no messages';
  if (run.branch) return 'An agent in a parallel step takes no messages';
  // Without a session or a conversation there is nothing the message could continue.
  if (run.provider === 'openrouter' && !run.conversationId)
    return 'This agent keeps no session, so it takes no messages';
  return null;
}

async function runState(tx: TransactionSql | typeof sql, id: string, lock = false) {
  const [run] = await tx<RunState[]>`SELECT r.status, r.provider,
      r.conversation_id AS "conversationId", r.task_id AS "taskId",
      coalesce(r.input->'merge', 'null') <> 'null' AS merge, r.input ? 'openPull' AS "openPull",
      EXISTS (SELECT 1 FROM workflow_branch_runs b WHERE b.run_id = r.id) AS branch
    FROM runs r WHERE r.id=${id} ${lock ? tx`FOR UPDATE OF r` : tx``}`;
  if (!run) throw new NotFoundError('Run not found');
  return run;
}

/** What a run's page needs: its waiting message, and why it takes none while it works. */
export async function runMessages(id: string) {
  const [message] = await sql<QueuedMessage[]>`SELECT run_id AS "runId", id, prompt, error
    FROM queued_messages WHERE run_id=${id}`;
  const run = await runState(sql, id);
  return {
    queuedMessage: message ?? null,
    messageBlocked: terminal(run.status) ? null : blocked(run),
  };
}

/** Keeps the message on a run that still works, in place of the one that waited there. */
export async function queueMessage(runId: string, raw: unknown, sentBy: Starter = null) {
  const input = conversationMessageSchema.parse(raw);
  return sql.begin(async (tx) => {
    // The lock makes the run's end wait: a message is either there when it ends or refused.
    const run = await runState(tx, runId, true);
    if (terminal(run.status))
      throw new ConflictError('The run has ended meanwhile; send the message as a follow-up');
    const reason = blocked(run);
    if (reason) throw new ConflictError(reason);
    const [row] = await tx<
      QueuedMessage[]
    >`INSERT INTO queued_messages(run_id,prompt,model,effort,sent_by)
      VALUES(${runId},${input.prompt},${input.model ?? null},${input.effort ?? null},${sentBy})
      ON CONFLICT (run_id) DO UPDATE SET prompt=excluded.prompt, model=excluded.model,
        effort=excluded.effort, sent_by=excluded.sent_by, updated_at=now()
      RETURNING run_id AS "runId", id, prompt, error`;
    return row;
  });
}

/** Waits for a send that is under way, so a message is removed or sent, never both. */
export async function removeMessage(runId: string) {
  const [gone] = await sql`DELETE FROM queued_messages WHERE run_id=${runId} RETURNING id`;
  if (!gone) throw new ConflictError('The message was already sent or removed');
}

async function start(runId: string, m: Message) {
  // Started before, but the message was not cleared.
  const [started] = await sql`SELECT id FROM runs WHERE id=${m.id}`;
  if (started) return;
  const run = await runState(sql, runId);
  if (run.conversationId) {
    const { prompt, model, effort } = m;
    await sendMessage(
      run.conversationId,
      { prompt, ...(model && { model }), ...(effort && { effort }) },
      m.id,
      m.sentBy,
    );
    return;
  }
  const to = await sql.begin((tx) =>
    runToContinue(tx, { taskId: run.taskId, runId }, CONTINUABLE_REASONS),
  );
  if (!('runId' in to)) throw new ConflictError(to.reason);
  await continueRun(to.runId, m.prompt, m.id, m.sentBy);
}

/**
 * Sends the message under its row's lock and removes it in that transaction. When the API stops in
 * between, the next try finds the run by the message's id. A refusal keeps the message, with why.
 */
async function send(runId: string, wait: boolean) {
  return sql.begin(async (tx) => {
    const [m] = await tx<Message[]>`SELECT id, prompt, model, effort, sent_by AS "sentBy"
      FROM queued_messages
      WHERE run_id=${runId} FOR UPDATE ${wait ? tx`` : tx`SKIP LOCKED`}`;
    if (!m) return null;
    try {
      await start(runId, m);
    } catch (e) {
      const error = redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
      await tx`UPDATE queued_messages SET error=${error}, updated_at=now() WHERE run_id=${runId}`;
      return { error };
    }
    await tx`DELETE FROM queued_messages WHERE run_id=${runId}`;
    return { runId: m.id };
  });
}

/** A person sends the message of a run that stopped, failed or could not be continued. */
export async function sendNow(runId: string) {
  if (!terminal((await runState(sql, runId)).status))
    throw new ConflictError('The run still works; the message is sent when it ends');
  const sent = await send(runId, true);
  if (!sent) throw new ConflictError('The message was already sent or removed');
  if (sent.error !== undefined) throw new ConflictError(sent.error);
  return { runId: sent.runId };
}

/**
 * Called by the worker: sends the messages of runs that completed, 10 s later because the runner
 * lets go of the folder only after it reports the end. A run its workflow still moves on from is
 * left to that workflow (messageForStep). One refusal is not tried again.
 */
export async function queuedMessageTick() {
  const due = await sql<{ runId: string }[]>`SELECT m.run_id AS "runId"
    FROM queued_messages m JOIN runs r ON r.id = m.run_id
    WHERE r.status = 'completed' AND m.error IS NULL
      AND r.updated_at <= now() - interval '10 seconds'
      AND NOT EXISTS (SELECT 1 FROM workflow_instances i
        WHERE i.current_run_id = r.id AND i.status = 'running')
    ORDER BY m.created_at LIMIT 50`;
  for (const { runId } of due) await send(runId, false);
}

const id = (raw: unknown) => z.guid().parse(raw);
export const queuedMessageRoutes = Router();
queuedMessageRoutes.put('/runs/:id/message', async (req, res) => {
  res.json(await queueMessage(id(req.params.id), req.body, req.user?.id));
});
queuedMessageRoutes.delete('/runs/:id/message', async (req, res) => {
  await removeMessage(id(req.params.id));
  res.json({ ok: true });
});
queuedMessageRoutes.post('/runs/:id/message/send', async (req, res) => {
  res.status(201).json(await sendNow(id(req.params.id)));
});
