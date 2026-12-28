'use client';
import { batchPauseTitles, type BatchPauseReason } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { resetTime } from '../settings/plan-usage';
import { useWorkspace } from '../shell/workspace';
import { waitsForReview } from './batch-summary';

type Row = Record<string, any>;
const badge = { running: 'working', paused: 'paused', done: 'done', cancelled: 'stopped' } as const;

/** How a batch stands: its status, and why it does not go on when it does not. */
export function BatchState({ batch }: { batch: Row }) {
  const { snapshot, now } = useWorkspace();
  const count = (status: string) => batch.counts[status] ?? 0;
  // #100: an item waits for a provider limit; the latest reset any sign-in reported is when.
  const limited = batch.items.some((x: Row) => x.reason === 'provider_limit');
  const limitedUntil = limited
    ? (snapshot.providerLimits ?? [])
        .map((l) => l.limitedUntil as string | null)
        .filter((x): x is string => !!x && Date.parse(x) > now)
        .sort()
        .at(-1)
    : undefined;
  return (
    <>
      <Badge variant={badge[batch.status as keyof typeof badge]}>{batch.status}</Badge>
      {batch.rolling && batch.status === 'running' && (
        <span className="text-muted">
          Rolling
          {!count('running') &&
            !count('waiting') &&
            !count('pending') &&
            ' · waiting for new tasks'}
        </span>
      )}
      {waitsForReview(batch) && (
        <span className="text-status-paused">
          Waiting for your review: move the finished tasks to Done to go on
        </span>
      )}
      {limitedUntil && (
        <span className="text-status-paused">
          Waiting for the usage limit to reset at {resetTime(limitedUntil, now)}
        </span>
      )}
      {batch.status === 'paused' && (
        <span className="text-status-paused">
          {batchPauseTitles[batch.pause_reason as BatchPauseReason] ?? 'Batch paused'}
        </span>
      )}
    </>
  );
}

/** Pause or resume, and cancel, of a running or paused batch. */
export function BatchActions({ batch, onChange }: { batch: Row; onChange: (batch: Row) => void }) {
  const { act, request, loading } = useWorkspace();
  const move = (action: string) =>
    void act(async () => onChange(await request(`/batches/${batch.id}/${action}`, {})));
  const next = batch.status === 'running' ? 'pause' : 'resume';
  return (
    <span className="ml-auto flex shrink-0 gap-2">
      <Button size="sm" variant="outline" disabled={loading} onClick={() => move(next)}>
        {next === 'pause' ? 'Pause' : 'Resume'}
      </Button>
      <Button size="sm" variant="ghost" disabled={loading} onClick={() => move('cancel')}>
        Cancel batch
      </Button>
    </span>
  );
}
