import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, sql as dsql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  addAgentNoteSchema,
  editAgentNoteSchema,
  keepAgentNoteSchema,
  MAX_AGENT_NOTES,
  MAX_NOTE_SUGGESTIONS_PER_RUN,
  redact,
  runNotesSchema,
  suggestNoteSchema,
  type RunNote,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { db, type Tx } from './db.js';
import { ConflictError } from './errors.js';
import { platformMessage } from './platform.js';
import type { PlatformRun } from './platform-token.js';
import * as s from './schema.js';

/**
 * #191: notes per agent and project. A suggestion is not an approval: it holds no run, and ending
 * the run leaves it waiting.
 */

const FULL = `This agent already has ${MAX_AGENT_NOTES} notes in this project`;
const KNOWN = 'This agent already has this note';

const kept = eq(s.agentNotes.state, 'kept');
const waiting = eq(s.agentNotes.state, 'waiting');
const inProject = (agentId: string, projectId: string) =>
  and(eq(s.agentNotes.agentId, agentId), eq(s.agentNotes.projectId, projectId));

/** One writer per agent, so the limits hold. Does not block inserts that only reference the agent. */
async function lockAgent(tx: Tx, agentId: string) {
  const [agent] = await tx
    .select({
      name: s.agents.name,
      archivedAt: s.agents.archivedAt,
      suggestNotes: s.agents.suggestNotes,
    })
    .from(s.agents)
    .where(eq(s.agents.id, agentId))
    .for('no key update');
  if (!agent) throw new NotFoundError('Agent not found');
  return agent;
}

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const rowsIn = (tx: Tx, agentId: string, projectId: string) =>
  tx.select().from(s.agentNotes).where(inProject(agentId, projectId));

/** The platform tool `suggest_note`. A refusal goes back to the agent as the tool's answer. */
export async function suggestNote(run: PlatformRun, raw: unknown) {
  const body = suggestNoteSchema.parse(redact(raw));
  const { agentId, projectId } = run;
  if (!agentId) throw new ConflictError('Only a run of an agent can suggest notes');
  return db.transaction(async (tx) => {
    // Serialises suggestions of one run, so its limit holds under parallel calls.
    await tx.execute(dsql`SELECT 1 FROM runs WHERE id=${run.id} FOR UPDATE`);
    const agent = await lockAgent(tx, agentId);
    if (!agent.suggestNotes) throw new ConflictError('This agent does not suggest notes');
    const rows = await rowsIn(tx, agentId, projectId);
    if (rows.some((r) => sameText(r.text, body.text))) return { known: true };
    // Counted from the timeline: a discarded suggestion is gone but still used one of the three.
    const [{ count }] = await tx
      .select({ count: dsql<number>`count(*)::int` })
      .from(s.events)
      .where(and(eq(s.events.runId, run.id), dsql`${s.events.data}->>'kind' = 'note'`));
    if (count >= MAX_NOTE_SUGGESTIONS_PER_RUN)
      throw new ConflictError(
        `A task can suggest at most ${MAX_NOTE_SUGGESTIONS_PER_RUN} notes; go on without this one`,
      );
    const started = runNotesSchema.parse((run.input as { notes?: unknown }).notes);
    const target = body.replaces === undefined ? undefined : started[body.replaces - 1];
    if (body.replaces !== undefined && !target)
      throw new Error(`You have no note number ${body.replaces}`);
    if (target && !rows.some((r) => r.id === target.id && r.state === 'kept'))
      throw new ConflictError(`Note number ${body.replaces} was deleted in the meantime`);
    if (!target && rows.filter((r) => r.state === 'kept').length >= MAX_AGENT_NOTES)
      throw new ConflictError(
        `${FULL}; use \`replaces\` with the number of a note this is a better text for`,
      );
    if (rows.filter((r) => r.state === 'waiting').length >= MAX_AGENT_NOTES)
      throw new ConflictError(`${MAX_AGENT_NOTES} suggestions already wait for the user`);
    await tx.insert(s.agentNotes).values({
      agentId,
      projectId,
      text: body.text,
      state: 'waiting',
      replaces: target?.id ?? null,
      runId: run.id,
    });
    await platformMessage(tx, run.id, `platform:note:${randomUUID()}`, {
      kind: 'note',
      text: `Suggested a note: ${body.text}`,
    });
    return { known: false };
  });
}

/**
 * The notes a run starts with. A new run gets the agent's kept notes, oldest first; one that goes
 * on with a session or a chat keeps those it started with, so its instructions do not change.
 */
export async function notesForRun(tx: Tx, run: PlatformRun): Promise<RunNote[]> {
  if (!run.agentId) return [];
  const input = run.input as { sessionId?: unknown; history?: unknown[] };
  const before =
    typeof input.sessionId === 'string'
      ? eq(s.runs.sessionId, input.sessionId)
      : input.history?.length && run.conversationId
        ? eq(s.runs.conversationId, run.conversationId)
        : undefined;
  if (before) {
    const [first] = await tx
      .select({ notes: dsql<unknown>`${s.runs.input}->'notes'` })
      .from(s.runs)
      .where(and(before, dsql`${s.runs.id} <> ${run.id}`))
      .orderBy(asc(s.runs.createdAt))
      .limit(1);
    return runNotesSchema.parse(first?.notes ?? []);
  }
  return tx
    .select({ id: s.agentNotes.id, text: s.agentNotes.text })
    .from(s.agentNotes)
    .where(and(inProject(run.agentId, run.projectId), kept))
    .orderBy(asc(s.agentNotes.createdAt), asc(s.agentNotes.id));
}

const replaced = alias(s.agentNotes, 'replaced');
const listNotes = (where: SQL | undefined) =>
  db
    .select({
      id: s.agentNotes.id,
      agentId: s.agentNotes.agentId,
      projectId: s.agentNotes.projectId,
      text: s.agentNotes.text,
      state: s.agentNotes.state,
      replaces: s.agentNotes.replaces,
      replacesText: replaced.text,
      runId: s.agentNotes.runId,
      taskTitle: s.tasks.title,
      createdByName: s.users.username,
      createdAt: s.agentNotes.createdAt,
      updatedAt: s.agentNotes.updatedAt,
    })
    .from(s.agentNotes)
    .innerJoin(s.agents, eq(s.agents.id, s.agentNotes.agentId))
    .innerJoin(s.projects, eq(s.projects.id, s.agentNotes.projectId))
    .leftJoin(replaced, eq(replaced.id, s.agentNotes.replaces))
    .leftJoin(s.runs, eq(s.runs.id, s.agentNotes.runId))
    .leftJoin(s.tasks, eq(s.tasks.id, s.runs.taskId))
    .leftJoin(s.users, eq(s.users.id, s.agentNotes.createdBy))
    .where(where)
    .orderBy(asc(s.agentNotes.createdAt), asc(s.agentNotes.id));

/** Suggestions for the cards under the bell; a retired agent's wait until it is back. */
export const listNoteSuggestions = () =>
  listNotes(and(waiting, isNull(s.agents.archivedAt), isNull(s.projects.archivedAt)));

export async function agentNotes(agentId: string) {
  const [agent] = await db
    .select({ id: s.agents.id })
    .from(s.agents)
    .where(eq(s.agents.id, agentId));
  if (!agent) throw new NotFoundError('Agent not found');
  return listNotes(eq(s.agentNotes.agentId, agentId));
}

type Change = { agentId: string; userId: string | null };
const working = (agent: { archivedAt: Date | null }) => {
  if (agent.archivedAt) throw new Error('Agent is archived');
};

/** Refuses a text another kept note has, and a note over the limit when `adds` one. */
async function checkKept(
  tx: Tx,
  at: { agentId: string; projectId: string },
  text: string,
  opts: { except?: string; adds: boolean },
) {
  const rows = (await rowsIn(tx, at.agentId, at.projectId)).filter((r) => r.state === 'kept');
  if (rows.some((r) => r.id !== opts.except && sameText(r.text, text)))
    throw new ConflictError(KNOWN);
  if (opts.adds && rows.length >= MAX_AGENT_NOTES)
    throw new ConflictError(`${FULL}; delete or change one first`);
}

async function noteOf(tx: Tx, agentId: string, noteId: string) {
  const [note] = await tx
    .select()
    .from(s.agentNotes)
    .where(and(eq(s.agentNotes.id, noteId), eq(s.agentNotes.agentId, agentId)));
  if (!note) throw new NotFoundError('Note not found');
  return note;
}

export async function addNote({ agentId, userId }: Change, raw: unknown) {
  const { projectId, text } = addAgentNoteSchema.parse(redact(raw));
  return db.transaction(async (tx) => {
    working(await lockAgent(tx, agentId));
    const [project] = await tx
      .select({ id: s.projects.id })
      .from(s.projects)
      .where(eq(s.projects.id, projectId));
    if (!project) throw new NotFoundError('Project not found');
    await checkKept(tx, { agentId, projectId }, text, { adds: true });
    const [row] = await tx
      .insert(s.agentNotes)
      .values({
        agentId,
        projectId,
        text,
        state: 'kept',
        createdBy: userId,
        decidedBy: userId,
        decidedAt: new Date(),
      })
      .returning();
    return row;
  });
}

export async function editNote({ agentId, userId }: Change, noteId: string, raw: unknown) {
  const { text } = editAgentNoteSchema.parse(redact(raw));
  return db.transaction(async (tx) => {
    working(await lockAgent(tx, agentId));
    const note = await noteOf(tx, agentId, noteId);
    if (note.state !== 'kept') throw new ConflictError('Keep the suggestion first');
    await checkKept(tx, note, text, { except: noteId, adds: false });
    const [row] = await tx
      .update(s.agentNotes)
      .set({ text, createdBy: userId, updatedAt: new Date() })
      .where(eq(s.agentNotes.id, noteId))
      .returning();
    return row;
  });
}

/** Keeps a suggestion. A better text takes the place of the note it replaces, in the same spot. */
export async function keepNote({ agentId, userId }: Change, noteId: string, raw: unknown) {
  const body = keepAgentNoteSchema.parse(redact(raw));
  return db.transaction(async (tx) => {
    working(await lockAgent(tx, agentId));
    const note = await noteOf(tx, agentId, noteId);
    if (note.state !== 'waiting') throw new ConflictError('This note is already kept');
    const text = body.text ?? note.text;
    const target = note.replaces ?? noteId;
    await checkKept(tx, note, text, { except: target, adds: !note.replaces });
    const now = new Date();
    const [row] = await tx
      .update(s.agentNotes)
      .set({
        text,
        state: 'kept',
        runId: note.runId,
        createdBy: text === note.text ? null : userId,
        decidedBy: userId,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(s.agentNotes.id, target))
      .returning();
    if (note.replaces) await tx.delete(s.agentNotes).where(eq(s.agentNotes.id, noteId));
    return row;
  });
}

/** Deletes a kept note or discards a suggestion; also for a retired agent. */
export async function deleteNote(agentId: string, noteId: string) {
  await db.transaction(async (tx) => {
    await lockAgent(tx, agentId);
    await noteOf(tx, agentId, noteId);
    await tx.delete(s.agentNotes).where(eq(s.agentNotes.id, noteId));
  });
  return { ok: true };
}
