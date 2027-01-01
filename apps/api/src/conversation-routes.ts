import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  conversationListQuerySchema,
  conversationPatchSchema,
  type QueuedMessage,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { NotFoundError } from './agents.js';
import { conversationPlans } from './ceo-plans.js';
import { getConversationRow, sendMessage, startConversation } from './conversations.js';
import * as s from './schema.js';

/** Conversations newest activity first, each with its latest run's status. */
export async function listConversations(raw: unknown) {
  const q = conversationListQuerySchema.parse(raw);
  return sql`
    SELECT c.id, c.agent_id AS "agentId", c.project_id AS "projectId", c.title,
      c.created_at AS "createdAt", c.updated_at AS "updatedAt", c.archived_at AS "archivedAt",
      l.id AS "latestRunId", l.status AS "latestStatus",
      greatest(c.updated_at, l.updated_at) AS "lastActivityAt"
    FROM conversations c
    LEFT JOIN LATERAL (SELECT id, status, updated_at FROM runs WHERE conversation_id=c.id
      ORDER BY created_at DESC LIMIT 1) l ON true
    WHERE ${q.archived ? sql`c.archived_at IS NOT NULL` : sql`c.archived_at IS NULL`}
      ${q.agentId ? sql`AND c.agent_id=${q.agentId}` : sql``}
    ORDER BY "lastActivityAt" DESC LIMIT 200`;
}

/**
 * The conversation and its turns, oldest first. `effort` is the level requested at launch,
 * `appliedEffort` what the session reported sending ('none' = none sent). `tools` are the root
 * agent's tool names while the run's events exist. `queued` are messages not sent yet (#224),
 * `plans` what the CEO proposed here.
 */
export async function conversationWithTurns(id: string) {
  const conversation = await getConversationRow(id);
  const turns = await sql`
    SELECT r.id AS "runId", r.prompt, r.input->>'model' AS model, r.input->>'effort' AS effort,
      r.applied_effort AS "appliedEffort", r.status, r.reason, r.error, r.reply, r.worktree,
      r.created_at AS "createdAt", r.updated_at AS "updatedAt",
      (SELECT sum(u.cost_usd)::float8 FROM run_usage u WHERE u.run_id=r.id) AS "costUsd",
      (SELECT coalesce(json_agg(coalesce(e.data->>'name', e.data->>'title', e.data->>'type')
          ORDER BY e.at, e.sequence), '[]'::json)
        FROM events e WHERE e.run_id=r.id AND e.type='tool' AND e.data->>'phase'='started'
          -- Codex reports its own messages and reasoning as items too; they are not tools.
          AND coalesce(e.data->>'type', '') NOT IN ('userMessage', 'agentMessage', 'reasoning')
      ) AS tools
    FROM runs r WHERE r.conversation_id=${id} ORDER BY r.created_at`;
  const queued = await sql<QueuedMessage[]>`SELECT q.run_id AS "runId", q.id, q.prompt, q.error
    FROM queued_messages q JOIN runs r ON r.id=q.run_id WHERE r.conversation_id=${id}
    ORDER BY q.created_at`;
  return { conversation, turns, queued, plans: await conversationPlans(id) };
}

export async function updateConversation(id: string, raw: unknown) {
  const input = conversationPatchSchema.parse(raw);
  const [row] = await db
    .update(s.conversations)
    .set({
      updatedAt: new Date(),
      ...(input.title !== undefined && { title: input.title }),
      ...(input.archived !== undefined && { archivedAt: input.archived ? new Date() : null }),
    })
    .where(eq(s.conversations.id, id))
    .returning();
  if (!row) throw new NotFoundError('Conversation not found');
  return row;
}

const uuid = z.guid();
const key = (headers: Record<string, unknown>) => uuid.parse(headers['idempotency-key']);

export const conversationRoutes = Router();
conversationRoutes.post('/conversations', async (req, res) => {
  res.status(201).json(await startConversation(req.body, key(req.headers), req.user?.id));
});
conversationRoutes.get('/conversations', async (req, res) => {
  res.json(await listConversations(req.query));
});
conversationRoutes.get('/conversations/:id', async (req, res) => {
  res.json(await conversationWithTurns(uuid.parse(req.params.id)));
});
conversationRoutes.patch('/conversations/:id', async (req, res) => {
  res.json(await updateConversation(uuid.parse(req.params.id), req.body));
});
conversationRoutes.post('/conversations/:id/messages', async (req, res) => {
  const id = uuid.parse(req.params.id);
  res.status(201).json(await sendMessage(id, req.body, key(req.headers), req.user?.id));
});
