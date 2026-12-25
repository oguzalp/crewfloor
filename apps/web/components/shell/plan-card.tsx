'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { RunLine, type Card } from './approval-card';
import { useWorkspace } from './workspace';

/** #188: a finished plan. Changes go to the agent, which plans again; only approving starts work. */
export function PlanCard({ approval: a, decide, disabled }: Card) {
  const { snapshot, act, request } = useWorkspace();
  const [note, setNote] = useState<string | null>(null);
  const r = a.request;
  const taskId = snapshot.runs.find((x) => x.id === a.runId)?.taskId;
  const task = snapshot.tasks.find((t) => t.id === taskId);
  const send = () =>
    act(async () => {
      const body = { decision: 'request_changes', note };
      const sent = await request(`/deliverables/${r.deliverableId}/decision`, body);
      if (sent.sentTo !== 'run') throw new Error(`The agent could not go on: ${sent.reason}`);
      setNote(null);
    }, 'Note sent; the agent plans again');
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Badge>plan</Badge>
        {r.title}
      </div>
      {task && <p className="py-1 text-xs text-muted">Task «{task.title}»</p>}
      <Link
        href={`/runs/${a.runId}`}
        className="block truncate py-0.5 text-sm text-accent hover:underline"
      >
        Read {r.name}
        {r.version > 1 && ` · v${r.version}`}
      </Link>
      <RunLine runId={a.runId} />
      {note !== null && (
        <label className="field">
          What should change?
          <textarea
            rows={3}
            maxLength={10000}
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {note === null ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              data-shortcut="r"
              onClick={() => decide(a.id, 'deny')}
            >
              Dismiss
            </Button>
            <Button variant="outline" size="sm" disabled={disabled} onClick={() => setNote('')}>
              Request changes
            </Button>
            <Button
              size="sm"
              disabled={disabled}
              data-shortcut="a"
              onClick={() => decide(a.id, 'allow')}
            >
              Approve and start
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => setNote(null)}>
              Back
            </Button>
            <Button size="sm" disabled={disabled || !note.trim()} onClick={() => void send()}>
              Send changes
            </Button>
          </>
        )}
      </div>
    </>
  );
}
