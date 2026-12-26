'use client';
import { useState } from 'react';
import { AGENT_NOTE_MAX, roleRank, type AgentNote } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { useAuthUser } from '../settings/use-auth-user';
import { useWorkspace } from '../shell/workspace';

/** A note works like an instruction, so only who may edit the agent may change its notes. */
export function useMayEditNotes() {
  const role = useAuthUser()?.role;
  return !!role && roleRank(role) >= roleRank('admin');
}

/** #191: one suggested note, to keep, edit and keep, or discard. */
export function NoteSuggestion({
  note,
  mayEdit,
  onDone,
}: {
  note: AgentNote;
  mayEdit: boolean;
  onDone?: () => void;
}) {
  const { act, request, loading } = useWorkspace();
  const [text, setText] = useState<string | null>(null);
  const path = `/agents/${note.agentId}/notes/${note.id}`;
  const send = (work: () => Promise<unknown>, message: string) =>
    void act(async () => {
      await work();
      onDone?.();
    }, message);
  const keep = () =>
    send(() => request(`${path}/keep`, text === null ? {} : { text }), 'Note kept');
  const discard = () => send(() => request(path, undefined, 'DELETE'), 'Suggestion discarded');
  return (
    <li className="flex flex-col gap-1 border-t border-line py-2 first:border-t-0">
      {note.replacesText && (
        <p className="m-0 text-xs break-words text-muted">Instead of: {note.replacesText}</p>
      )}
      {text === null ? (
        <p className="m-0 text-sm break-words">{note.text}</p>
      ) : (
        <label className="field">
          Note
          <textarea
            rows={3}
            maxLength={AGENT_NOTE_MAX}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      )}
      {mayEdit && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {text === null ? (
            <>
              <Button variant="ghost" size="sm" disabled={loading} onClick={discard}>
                Discard
              </Button>
              <Button variant="outline" size="sm" onClick={() => setText(note.text)}>
                Edit
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setText(null)}>
              Back
            </Button>
          )}
          <Button size="sm" disabled={loading || text?.trim() === ''} onClick={keep}>
            Keep
          </Button>
        </div>
      )}
    </li>
  );
}
