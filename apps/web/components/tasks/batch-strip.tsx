'use client';
import { resetTime } from '../settings/plan-usage';
import { useEffect, useState } from 'react';
import { batchPauseTitles, type BatchPauseReason } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;
const DAY = 24 * 60 * 60 * 1000;
const badge = { running: 'working', paused: 'paused', done: 'done', cancelled: 'stopped' } as const;

/** Open batches, plus the ones that ended in the last day so their final counts stay visible. */
const shown = (batch: Row, now: number) =>
  batch.status === 'running' ||
  batch.status === 'paused' ||
  (['done', 'cancelled'].includes(batch.status) && now - Date.parse(batch.ended_at) < DAY);

/**
 * Backlog batches on the Tasks board. Refetches on the shell's 5-second tick and on every
 * batch_* event of the stream, because batches are not part of /state.
 */
export function BatchStrip() {
  const { request, now, activity, setError } = useWorkspace();
  const [batches, setBatches] = useState<Row[]>([]);
  const lastBatchEvent = activity.find((e) => e.type.startsWith('batch_'))?.id;
  useEffect(() => {
    request('/batches')
      .then(setBatches)
      .catch((e: Error) => setError(e.message));
  }, [request, setError, now, lastBatchEvent]);

  const visible = batches.filter((b) => shown(b, now));
  if (!visible.length) return null;
  const replace = (next: Row) => setBatches((all) => all.map((b) => (b.id === next.id ? next : b)));
  return (
    <section aria-label="Backlog batches" className="flex flex-col gap-2">
      {visible.map((batch) => (
        <BatchRow key={batch.id} batch={batch} onChange={replace} />
      ))}
    </section>
  );
}

function BatchRow({ batch, onChange }: { batch: Row; onChange: (batch: Row) => void }) {
  const { act, request, loading, snapshot, now } = useWorkspace();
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
  const total = batch.items.length - count('skipped');
  const move = (action: string) =>
    void act(async () => onChange(await request(`/batches/${batch.id}/${action}`, {})));
  const open = batch.status === 'running' || batch.status === 'paused';
  return (
    <article
      aria-label={`Batch ${batch.name}`}
      className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-panel px-3 py-2 text-label"
    >
      <b className="font-medium">{batch.name}</b>
      <Badge variant={badge[batch.status as keyof typeof badge]}>{batch.status}</Badge>
      <span className="font-mono text-muted">
        {count('done')}/{total} done · {count('running')} running · {count('waiting')} waiting ·{' '}
        {count('escalated')} escalated
      </span>
      {batch.rolling && batch.status === 'running' && (
        <span className="text-muted">
          Rolling
          {!count('running') &&
            !count('waiting') &&
            !count('pending') &&
            ' · waiting for new tasks'}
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
      {open && (
        <span className="ml-auto flex gap-2">
          {batch.status === 'running' ? (
            <Button size="sm" variant="outline" disabled={loading} onClick={() => move('pause')}>
              Pause
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={loading} onClick={() => move('resume')}>
              Resume
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => move('cancel')}>
            Cancel batch
          </Button>
        </span>
      )}
    </article>
  );
}
