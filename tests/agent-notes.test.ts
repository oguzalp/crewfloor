import { describe, expect, it } from 'vitest';
import {
  AGENT_NOTE_MAX,
  agentFieldsSchema,
  agentNoteTextSchema,
  runNotesSchema,
  suggestNoteSchema,
  withNotes,
  type AgentNote,
} from '../packages/shared/src/index';
import { noteGroups, notesByProject } from '../apps/web/components/notes/note-groups';
import { platformMcpServer } from '../apps/runner/src/config';

describe('agent notes (#191)', () => {
  it('puts the notes after the instructions, which stay as they are', () => {
    const notes = [
      { id: 'a', text: 'Run pnpm db:up before the tests' },
      { id: 'b', text: 'The API port is 4000' },
    ];
    const text = withNotes('Be careful.', notes);
    expect(text.startsWith('Be careful.\n\n## Notes from earlier work in this project\n')).toBe(
      true,
    );
    expect(text).toContain('Your task, your instructions and your permissions win over them.');
    expect(text.endsWith('\n1. Run pnpm db:up before the tests\n2. The API port is 4000')).toBe(
      true,
    );
    expect(withNotes('Be careful.', notes)).toBe(text);
    expect(withNotes('Be careful.', [])).toBe('Be careful.');
    expect(withNotes('', notes)).toMatch(/^## Notes/);
  });

  it('keeps a note on one line and within its limit', () => {
    expect(agentNoteTextSchema.parse('  Use\n\n## pnpm\t9 ')).toBe('Use ## pnpm 9');
    expect(agentNoteTextSchema.parse('x'.repeat(AGENT_NOTE_MAX))).toHaveLength(AGENT_NOTE_MAX);
    expect(() => agentNoteTextSchema.parse('x'.repeat(AGENT_NOTE_MAX + 1))).toThrow(
      'at most 300 characters',
    );
    expect(() => agentNoteTextSchema.parse(' \n ')).toThrow('Write the note');
    expect(suggestNoteSchema.safeParse({ text: 'x', replaces: 0 }).success).toBe(false);
    expect(suggestNoteSchema.safeParse({ text: 'x', agentId: 'y' }).success).toBe(false);
  });

  it('reads a run without notes, or with damaged ones, as none', () => {
    expect(runNotesSchema.parse(undefined)).toEqual([]);
    expect(runNotesSchema.parse([{ id: 1 }])).toEqual([]);
  });

  it('lets an agent suggest unless the switch is off', () => {
    const agent = { name: 'Ada', runtime: 'claude' };
    expect(agentFieldsSchema.parse(agent).suggestNotes).toBe(true);
    const run = { id: 'r', platformToken: 't', provider: 'claude' } as any;
    expect(platformMcpServer({ ...run, suggestNotes: true })!.env.CREWFLOOR_SUGGEST_NOTES).toBe(
      '1',
    );
    expect(platformMcpServer(run)!.env).not.toHaveProperty('CREWFLOOR_SUGGEST_NOTES');
  });

  it('groups suggestions by run and notes by project', () => {
    const note = (id: string, more: Partial<AgentNote>) =>
      ({ id, projectId: 'p1', runId: null, state: 'waiting', ...more }) as AgentNote;
    const rows = [
      note('1', { runId: 'r1' }),
      note('2', {}),
      note('3', { runId: 'r1' }),
      note('4', { projectId: 'p2', state: 'kept' }),
    ];
    expect(noteGroups(rows.slice(0, 3)).map((g) => g.map((n) => n.id))).toEqual([
      ['1', '3'],
      ['2'],
    ]);
    expect(noteGroups(undefined)).toEqual([]);
    const groups = notesByProject(rows, (id) => ({ p1: 'Zeta', p2: 'Alpha' })[id]!);
    expect(groups.map((g) => [g.name, g.kept.length, g.waiting.length])).toEqual([
      ['Alpha', 1, 0],
      ['Zeta', 0, 3],
    ]);
  });
});
