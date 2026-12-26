'use client';
import { StickyNote } from 'lucide-react';
import type { AgentNote } from '@crewfloor/shared';
import { RunLine } from '../shell/approval-card';
import { findProject } from '../shell/lib/snapshot';
import { useWorkspace } from '../shell/workspace';
import { NoteSuggestion } from './note-suggestion';

/** #191: what one run suggests. Not an approval: the run and its task go on without an answer. */
export function NoteCard({ notes, mayEdit }: { notes: AgentNote[]; mayEdit: boolean }) {
  const { snapshot } = useWorkspace();
  const [{ agentId, projectId, runId, taskTitle }] = notes;
  const agent = snapshot.agents.find((a) => a.id === agentId)?.name ?? 'An agent';
  const project = findProject(snapshot, projectId)?.name ?? 'this project';
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <StickyNote size={16} />
        {agent} suggests {notes.length === 1 ? 'a note' : `${notes.length} notes`}
      </div>
      <p className="m-0 py-1 text-xs text-muted">
        {taskTitle && `From the task «${taskTitle}». `}A note you keep goes to {agent} at the start
        of every new task in {project}.
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {notes.map((note) => (
          <NoteSuggestion key={note.id} note={note} mayEdit={mayEdit} />
        ))}
      </ul>
      {!mayEdit && <p className="m-0 text-xs text-faint">An admin decides about notes.</p>}
      {runId && <RunLine runId={runId} />}
    </>
  );
}
