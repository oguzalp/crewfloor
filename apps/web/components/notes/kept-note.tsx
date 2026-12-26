'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Pencil, Trash2 } from 'lucide-react';
import type { AgentNote } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { NoteDialog } from './note-dialog';

/** A note in use: its text, who wrote it, from which run and when. */
export function KeptNote({
  note,
  mayEdit,
  onDone,
}: {
  note: AgentNote;
  mayEdit: boolean;
  onDone: () => void;
}) {
  const { act, request, snapshot, loading } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const agent = snapshot.agents.find((a) => a.id === note.agentId);
  const remove = () =>
    void act(async () => {
      await request(`/agents/${note.agentId}/notes/${note.id}`, undefined, 'DELETE');
      onDone();
    }, 'Note deleted');
  return (
    <li className="flex items-start gap-2 border-t border-line py-2 first:border-t-0">
      <div className="min-w-0 flex-1">
        <p className="m-0 text-sm break-words">{note.text}</p>
        <p className="m-0 text-xs text-faint">
          {note.createdByName ?? agent?.name ?? 'Agent'} · {relative(note.updatedAt)}
          {note.runId && (
            <>
              {' · '}
              <Link href={`/runs/${note.runId}`} className="text-accent hover:underline">
                {note.taskTitle ? `from «${note.taskTitle}»` : 'from a run'}
              </Link>
            </>
          )}
        </p>
      </div>
      {mayEdit && (
        <div className="flex shrink-0">
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Edit note: ${note.text}`}
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Delete note: ${note.text}`}
            disabled={loading}
            onClick={remove}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      )}
      {editing && agent && (
        <NoteDialog agent={agent} note={note} onClose={() => setEditing(false)} onDone={onDone} />
      )}
    </li>
  );
}
