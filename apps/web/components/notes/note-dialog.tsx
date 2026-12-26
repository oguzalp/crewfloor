'use client';
import { useState } from 'react';
import { AGENT_NOTE_MAX, type AgentNote } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** Writes a new note for one project, or changes the text of one. */
export function NoteDialog({
  agent,
  note,
  onClose,
  onDone,
}: {
  agent: Row;
  note?: AgentNote;
  onClose: () => void;
  onDone: () => void;
}) {
  const { snapshot, selectedProject, request } = useWorkspace();
  const [projectId, setProjectId] = useState<string>(selectedProject ?? snapshot.projects[0]?.id);
  const [text, setText] = useState(note?.text ?? '');
  const save = async () => {
    if (note) await request(`/agents/${agent.id}/notes/${note.id}`, { text }, 'PATCH');
    else await request(`/agents/${agent.id}/notes`, { projectId, text });
    onDone();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={note ? 'Edit note' : `Add a note for ${agent.name}`}
      description={`${agent.name} gets it at the start of every new task in the project. Rules for all agents belong in the project's CLAUDE.md or AGENTS.md.`}
      disabled={!text.trim()}
      message="Note saved"
      onSubmit={save}
    >
      {!note && (
        <Field label="Project">
          <SelectField value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {snapshot.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        </Field>
      )}
      <Field label="Note" hint={`${text.length} of ${AGENT_NOTE_MAX} characters`}>
        <textarea
          rows={3}
          maxLength={AGENT_NOTE_MAX}
          placeholder="Run pnpm db:up before the tests"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
