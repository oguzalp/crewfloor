import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  conversationHistory,
  conversationMessageSchema,
  modelAllowed,
  startConversationSchema,
  terminal,
  type ConversationMessage,
  type Runtime,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ceoChatInput } from './ceo-context.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { enqueueRun } from './service.js';
import * as s from './schema.js';

type Conversation = typeof s.conversations.$inferSelect;
const TITLE_MAX = 60;

/** Skills a continuation installs: the parent's, because it shares the parent's worktree. */
export const parentSkillsSchema = z.object({
  skills: z
    .array(z.object({ slug: z.string(), content: z.string(), revision: z.number().optional() }))
    .default([]),
});

/** The agent's runtime, after checking the agent, the project and a model override. */
async function checkTarget(agentId: string, projectId: string, model?: string) {
  const [agent] = await sql<{ runtime: Runtime; archived_at: Date | null; project: boolean }[]>`
    SELECT runtime, archived_at, EXISTS(SELECT 1 FROM projects WHERE id=${projectId}) AS project
    FROM agents WHERE id=${agentId}`;
  if (!agent) throw new NotFoundError('Agent not found');
  if (agent.archived_at) throw new Error('Agent is archived');
  if (!agent.project) throw new NotFoundError('Project not found');
  // Claude's catalog lists Anthropic models only, which also covers an OpenRouter connection.
  if (model && !modelAllowed(agent.runtime, model))
    throw new Error(`Model "${model}" is not available for ${agent.runtime}`);
  return agent.runtime;
}

/** An empty model or effort lets resolveLaunch apply the agent's own, explicitly. */
const launchFor = (c: Conversation, m: ConversationMessage) => ({
  projectId: c.projectId,
  agentId: c.agentId,
  prompt: m.prompt,
  model: m.model ?? '',
  effort: m.effort ?? null,
});

/** The run an Idempotency-Key already made, or null; another request under the key conflicts. */
async function replayed(key: string, prompt: string, conversationId?: string) {
  const [run] = await db.select().from(s.runs).where(eq(s.runs.id, key));
  if (!run) return null;
  if (
    !run.conversationId ||
    run.prompt !== prompt ||
    (conversationId && run.conversationId !== conversationId)
  )
    throw new Error('Idempotency key conflict');
  return run;
}

/** Creates a conversation (titled by its prompt) and its first run. */
export async function startConversation(raw: unknown, key: string, startedBy: Starter = null) {
  const input = startConversationSchema.parse(raw);
  const replay = await replayed(key, input.prompt);
  if (replay)
    return { conversation: await getConversationRow(replay.conversationId!), run: replay };
  const runtime = await checkTarget(input.agentId, input.projectId, input.model);
  const [conversation] = await db
    .insert(s.conversations)
    .values({
      agentId: input.agentId,
      projectId: input.projectId,
      title: input.prompt.slice(0, TITLE_MAX),
    })
    .returning();
  const drop = () => db.delete(s.conversations).where(eq(s.conversations.id, conversation.id));
  try {
    const extra = {
      ...(await ceoChatInput(conversation, input.prompt, runtime)),
      conversationId: conversation.id,
    };
    const run = await enqueueRun(launchFor(conversation, input), key, extra, startedBy);
    if (run.conversationId === conversation.id) return { conversation, run };
    // A concurrent request with the same key won the run insert: answer with its conversation.
    await drop();
    return { conversation: await getConversationRow(run.conversationId!), run };
  } catch (e) {
    await drop();
    throw e;
  }
}

/**
 * What continues the thread. Claude and Codex resume the latest run with a session (session,
 * worktree, skills); OpenRouter replays earlier turns as `history`. An active or interrupted
 * latest run blocks the message: nothing is ever replayed.
 */
async function continuation(conversationId: string, runtime: Runtime) {
  const runs = await sql<
    {
      status: string;
      prompt: string;
      reply: string | null;
      session_id: string | null;
      worktree: string | null;
      skills: unknown;
    }[]
  >`SELECT status, prompt, reply, session_id, worktree, input->'skills' AS skills
    FROM runs WHERE conversation_id=${conversationId} ORDER BY created_at`;
  const latest = runs.at(-1);
  if (latest && !terminal(latest.status)) throw new ConflictError('Wait for the current reply');
  if (latest?.status === 'interrupted')
    throw new ConflictError('Inspect the interrupted run first');
  if (runtime === 'openrouter') return { history: conversationHistory(runs) };
  const parent = [...runs].reverse().find((r) => r.session_id && r.worktree);
  if (!parent) return {};
  const { skills } = parentSkillsSchema.parse({ skills: parent.skills ?? undefined });
  return { sessionId: parent.session_id, worktree: parent.worktree, skills };
}

/** A message is a run that continues the conversation's latest run. */
export async function sendMessage(
  conversationId: string,
  raw: unknown,
  key: string,
  startedBy: Starter = null,
) {
  const input = conversationMessageSchema.parse(raw);
  const replay = await replayed(key, input.prompt, conversationId);
  if (replay) return replay;
  const conversation = await getConversationRow(conversationId);
  if (conversation.archivedAt) throw new ConflictError('Unarchive to continue');
  const runtime = await checkTarget(conversation.agentId, conversation.projectId, input.model);
  // shortcut: two different keys sent at once can both pass the active check; the UI disables
  // Send while a run is active. Upgrade to a conversation lock if another client appears.
  const extra = await continuation(conversationId, runtime);
  const ceo = await ceoChatInput(conversation, input.prompt, runtime);
  const carried = { ...extra, ...ceo, conversationId };
  return enqueueRun(launchFor(conversation, input), key, carried, startedBy);
}

export async function getConversationRow(id: string) {
  const [row] = await db.select().from(s.conversations).where(eq(s.conversations.id, id));
  if (!row) throw new NotFoundError('Conversation not found');
  return row;
}
