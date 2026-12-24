'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { REVIEW_NOTES_MAX, type ChangesSentTo, type ReviewNote } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import type { DraftNote } from './review-draft';

const toNote = ({ path, side, from, to, code, note }: DraftNote): ReviewNote => ({
  path,
  side,
  from,
  to,
  code,
  note,
});

type Sent = { sentTo: ChangesSentTo; runId?: string; reason?: string };

/** Sends every note at once; what could not go to the agent is said here. */
export function SendNotes({
  runId,
  notes,
  message,
  unsaved,
  onMessage,
  onSent,
}: {
  runId: string;
  notes: DraftNote[];
  message: string;
  unsaved: boolean;
  onMessage: (message: string) => void;
  onSent: () => void;
}) {
  const { act, request, loading } = useWorkspace();
  const router = useRouter();
  const [sent, setSent] = useState<Sent | null>(null);
  const send = async () => {
    const answer: Sent = await request(`/runs/${runId}/review`, {
      message,
      notes: notes.map(toNote),
    });
    setSent(answer);
    if (answer.sentTo !== 'none') onSent();
    if (answer.sentTo === 'run') router.push(`/runs/${answer.runId}`);
  };
  return (
    <>
      {sent && sent.sentTo !== 'run' && (
        <p className="alert" role="status">
          The agent&apos;s session could not continue ({sent.reason}).{' '}
          {sent.sentTo === 'comment'
            ? 'Your notes are now a comment on the task, for the next run.'
            : 'Your notes are still here; send them again later.'}
        </p>
      )}
      {!!notes.length && (
        <div className="diff-send">
          <label className="field">
            Message for the agent (optional)
            <textarea
              rows={2}
              maxLength={5000}
              value={message}
              onChange={(e) => onMessage(e.target.value)}
            />
          </label>
          {unsaved && (
            <p className="subtle text-xs">
              This browser does not keep your notes: they are lost when you leave the page.
            </p>
          )}
          {notes.length >= REVIEW_NOTES_MAX && (
            <p className="subtle text-xs">
              {REVIEW_NOTES_MAX} notes fit in one review. Send these first.
            </p>
          )}
          <Button size="sm" disabled={loading} onClick={() => void act(send)}>
            Send to agent ({notes.length})
          </Button>
        </div>
      )}
    </>
  );
}
