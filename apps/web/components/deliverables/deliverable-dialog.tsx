'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { ChangesSentTo, Deliverable } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useAuthUser } from '../settings/use-auth-user';
import { useWorkspace } from '../shell/workspace';
import { DeliverablePreview } from './deliverable-preview';

type Sent = { sentTo: ChangesSentTo; runId?: string; reason?: string };

function SentNote({ sent }: { sent: Sent }) {
  if (sent.sentTo === 'run')
    return (
      <p className="alert" role="status">
        Your note was sent: the agent continues its session.{' '}
        <Link href={`/runs/${sent.runId}`}>Open the run</Link>
      </p>
    );
  return (
    <p className="alert" role="status">
      The agent&apos;s session could not continue ({sent.reason}).{' '}
      {sent.sentTo === 'comment'
        ? 'Your note is now a comment on the task, for the next run.'
        : 'Your note is kept on this file only.'}
    </p>
  );
}

/** #159: one version of a file, with Approve and Request changes on the newest one. */
export function DeliverableDialog({
  item: d,
  onClose,
  onDecided,
}: {
  item: Deliverable;
  onClose: () => void;
  onDecided: () => void;
}) {
  const { act, request, loading } = useWorkspace();
  const user = useAuthUser();
  const [note, setNote] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const decide = (body: object) => request(`/deliverables/${d.id}/decision`, body);
  const canDecide = d.latest && !!user && user.role !== 'viewer';
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={d.title ?? d.name}
      description={`${d.name} · version ${d.version}${d.latest ? '' : ' · a newer version exists'}`}
    >
      <div className="dialog-form">
        <DeliverablePreview item={d} />
        {d.note && !sent && (
          <p className="text-sm whitespace-pre-wrap">
            <span className="text-muted">Changes requested by {d.decidedBy ?? 'a user'}: </span>
            {d.note}
          </p>
        )}
        {sent && <SentNote sent={sent} />}
        {canDecide && !sent && note !== null && (
          <label className="field">
            What should change?
            <textarea
              rows={4}
              maxLength={10000}
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        )}
        {canDecide && !sent && (
          <div className="dialog-actions">
            {note === null ? (
              <Button variant="outline" disabled={loading} onClick={() => setNote('')}>
                Request changes
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={loading || !note.trim()}
                onClick={() =>
                  void act(async () => {
                    setSent(await decide({ decision: 'request_changes', note }));
                    onDecided();
                  })
                }
              >
                Send changes
              </Button>
            )}
            {d.state !== 'approved' && note === null && (
              <Button
                disabled={loading}
                onClick={() =>
                  void act(
                    async () => {
                      await decide({ decision: 'approve' });
                      onDecided();
                      onClose();
                    },
                    d.plan ? 'Plan approved; the agent starts' : 'Deliverable approved',
                  )
                }
              >
                {d.plan ? 'Approve and start' : 'Approve'}
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
