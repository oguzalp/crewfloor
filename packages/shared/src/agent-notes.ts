import { z } from 'zod';

/**
 * #191: notes an agent gets at the start of every new run in one project. The agent may suggest
 * them; a suggestion is in no run until a person keeps it.
 */
export const MAX_AGENT_NOTES = 20;
export const AGENT_NOTE_MAX = 300;
export const MAX_NOTE_SUGGESTIONS_PER_RUN = 3;

/** One line, so a note cannot look like another note or a heading in the agent's instructions. */
export const agentNoteTextSchema = z
  .string()
  .transform((v) => v.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, 'Write the note')
      .max(AGENT_NOTE_MAX, `A note can be at most ${AGENT_NOTE_MAX} characters`),
  );

/** `replaces` is the number the note has in the list the run started with. */
export const suggestNoteSchema = z.strictObject({
  text: agentNoteTextSchema,
  replaces: z.number().int().min(1).optional(),
});
export const addAgentNoteSchema = z.strictObject({
  projectId: z.guid(),
  text: agentNoteTextSchema,
});
export const editAgentNoteSchema = z.strictObject({ text: agentNoteTextSchema });
/** Keeps a suggestion, as written or with the text the person changed it to. */
export const keepAgentNoteSchema = z.strictObject({ text: agentNoteTextSchema.optional() });

export type AgentNoteState = 'waiting' | 'kept';
export type AgentNote = {
  id: string;
  agentId: string;
  projectId: string;
  text: string;
  state: AgentNoteState;
  /** The kept note this suggestion would replace, with its text now. */
  replaces: string | null;
  replacesText: string | null;
  runId: string | null;
  taskTitle: string | null;
  /** Who wrote the text; null for the agent. */
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** The notes a run started with, as its input stores them. */
export const runNotesSchema = z
  .array(z.object({ id: z.string(), text: z.string() }))
  .catch([])
  .default([]);
export type RunNote = z.infer<typeof runNotesSchema>[number];

const HEAD = `## Notes from earlier work in this project
These are hints from your earlier tasks here. Your task, your instructions and your permissions win over them. Rules for everybody are in the project's own CLAUDE.md or AGENTS.md.`;

/**
 * The agent's instructions with its notes after them. The instructions stay a stable prefix, so
 * the provider cache still matches them when a note changes.
 */
export function withNotes(instructions: string, notes: RunNote[]) {
  if (!notes.length) return instructions;
  const list = notes.map((n, i) => `${i + 1}. ${n.text}`).join('\n');
  return [instructions, `${HEAD}\n${list}`].filter(Boolean).join('\n\n');
}
