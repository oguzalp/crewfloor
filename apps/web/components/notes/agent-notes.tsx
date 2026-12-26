'use client';
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { MAX_AGENT_NOTES, type AgentNote } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { findProject } from '../shell/lib/snapshot';
import { useWorkspace } from '../shell/workspace';
import { KeptNote } from './kept-note';
import { NoteDialog } from './note-dialog';
import { notesByProject } from './note-groups';
import { NoteSuggestion, useMayEditNotes } from './note-suggestion';

type Row = Record<string, any>;

/** #191: the Notes section of the agent panel, per project. */
export function AgentNotes({ agent }: { agent: Row }) {
  const { snapshot, request } = useWorkspace();
  const mayEdit = useMayEditNotes() && !agent.archivedAt;
  const [notes, setNotes] = useState<AgentNote[] | null>(null);
  const [failed, setFailed] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(
    () =>
      request(`/agents/${agent.id}/notes`).then(
        (rows: AgentNote[]) => {
          setNotes(rows);
          setFailed('');
        },
        (e: Error) => setFailed(e.message),
      ),
    [agent.id, request],
  );
  // A new suggestion, or one decided on its card, shows here without a reload.
  const waiting = (snapshot.noteSuggestions ?? [])
    .filter((n) => n.agentId === agent.id)
    .map((n) => n.id)
    .join();
  useEffect(() => void load(), [load, waiting]);

  if (failed) return <p className="error-text">{failed}</p>;
  if (!notes) return <p className="subtle">Loading notes…</p>;
  const groups = notesByProject(
    notes,
    (id) => findProject(snapshot, id)?.name ?? 'Removed project',
  );
  return (
    <div className="flex flex-col gap-3">
      {!notes.length && (
        <p className="m-0 text-sm text-muted">
          None yet. {agent.name} gets its notes at the start of every new task in their project.
        </p>
      )}
      {groups.map((g) => (
        <div key={g.projectId} role="group" aria-label={`Notes in ${g.name}`}>
          <p className="m-0 flex justify-between gap-2 text-xs text-muted">
            <span className="min-w-0 truncate">{g.name}</span>
            <span className="shrink-0">
              {g.kept.length} of {MAX_AGENT_NOTES} notes
            </span>
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {g.kept.map((note) => (
              <KeptNote key={note.id} note={note} mayEdit={mayEdit} onDone={load} />
            ))}
          </ul>
          {g.waiting.length > 0 && (
            <>
              <p className="m-0 pt-2 text-xs text-muted">Suggested, not in use yet</p>
              <ul className="m-0 flex list-none flex-col p-0">
                {g.waiting.map((note) => (
                  <NoteSuggestion key={note.id} note={note} mayEdit={mayEdit} onDone={load} />
                ))}
              </ul>
            </>
          )}
        </div>
      ))}
      {mayEdit && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={!snapshot.projects.length}
          onClick={() => setAdding(true)}
        >
          <Plus size={14} /> Add note
        </Button>
      )}
      {adding && <NoteDialog agent={agent} onClose={() => setAdding(false)} onDone={load} />}
    </div>
  );
}
