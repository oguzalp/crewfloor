'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { transcriptLoadSchema } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;
/** After this long without an answer the button can be pressed again. */
const WAIT_MS = 60_000;

/** The outcome of the last requested load, as the runner reported it. */
export function lastTranscriptLoad(session: Row | undefined) {
  const parsed = transcriptLoadSchema.safeParse(session?.data?.transcriptLoad);
  return parsed.success ? parsed.data : undefined;
}

/** Claude and Codex keep a transcript file; a subagent's is read with its parent session. */
export const canLoadTranscript = (session: Row) =>
  !session.managed && !session.parentId && ['claude', 'codex'].includes(session.provider);

/**
 * Reads the session's whole transcript from the host (#242): sessions from before monitoring, from
 * Codex history or with deleted content have none stored. The page remounts when the load ends.
 */
export function TranscriptLoad({ session, empty }: { session: Row; empty: boolean }) {
  const { snapshot, now, act, request } = useWorkspace();
  const [askedAt, setAskedAt] = useState(0);
  const online = runnerOnline(snapshot.settings.runner, now);
  const pending = askedAt > 0 && now - askedAt < WAIT_MS;
  const error = lastTranscriptLoad(session)?.error;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        disabled={!online || pending}
        onClick={() =>
          void act(async () => {
            await request(`/sessions/${encodeURIComponent(session.id)}/transcript`, {});
            setAskedAt(Date.now());
          })
        }
      >
        {pending && <Loader2 className="spin" size={14} />}
        {pending ? 'Reading transcript…' : empty ? 'Load transcript' : 'Reload full transcript'}
      </Button>
      {!online && (
        <span className="subtle text-sm">Start the host runner to read the transcript.</span>
      )}
      {error && !pending && (
        <span role="alert" className="text-sm text-status-stopped">
          Could not load the transcript: {error}
        </span>
      )}
    </div>
  );
}
