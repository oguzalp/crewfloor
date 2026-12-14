'use client';
import { resetTime } from '../settings/plan-usage';
import { useEffect, useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { batchPauseTitles, type BatchPauseReason } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;
const badge = { running: 'working', paused: 'paused', done: 'done', cancelled: 'stopped' } as const;

/** Running and paused batches stay in view; finished and cancelled ones fold into "past". */
const isOpen = (batch: Row) => batch.status === 'running' || batch.status === 'paused';

/**
 * Backlog batches on the Tasks board. Refetches on the shell's 5-second tick and on every
 * batch_* event of the stream, because batches are not part of /state.
 */
export function BatchStrip() {
  const { act, request, loading, now, activity, setError } = useWorkspace();
  const [batches, setBatches] = useState<Row[]>([]);
  const lastBatchEvent = activity.find((e) => e.type.startsWith('batch_'))?.id;
  useEffect(() => {
    request('/batches')
      .then(setBatches)
      .catch((e: Error) => setError(e.message));
  }, [request, setError, now, lastBatchEvent]);

  const [pastOpen, setPastOpen] = useState(false);
  const active = batches.filter(isOpen);
  const past = batches.filter((b) => !isOpen(b));
  if (!batches.length) return null;
  const replace = (next: Row) => setBatches((all) => all.map((b) => (b.id === next.id ? next : b)));
  const drop = (id: string) => setBatches((all) => all.filter((b) => b.id !== id));
  const clearPast = () => {
    const n = past.length;
    if (!confirm(`Delete ${n} past ${n === 1 ? 'batch' : 'batches'}? Their tasks and runs stay.`))
      return;
    void act(async () => {
      await request('/batches', undefined, 'DELETE');
      setBatches((all) => all.filter(isOpen));
      setPastOpen(false);
    }, 'Past batches deleted');
  };
  return (
    <section aria-label="Backlog batches" className="flex flex-col gap-1.5">
      {active.map((batch) => (
        <BatchRow key={batch.id} batch={batch} onChange={replace} />
      ))}
      {past.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={pastOpen}
            aria-controls="past-batches"
            onClick={() => setPastOpen((o) => !o)}
            className="flex w-fit items-center gap-1 rounded-sm px-1 text-label text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRight
              size={14}
              aria-hidden
              className={`transition-transform motion-reduce:transition-none ${pastOpen ? 'rotate-90' : ''}`}
            />
            {past.length} past {past.length === 1 ? 'batch' : 'batches'}
          </button>
          {pastOpen && (
            <div id="past-batches" className="flex flex-col gap-1.5">
              {past.map((batch) => (
                <BatchRow key={batch.id} batch={batch} onChange={replace} onDelete={drop} />
              ))}
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                disabled={loading}
                onClick={clearPast}
              >
                <Trash2 size={14} /> Clear past batches
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Only the counts that say something: done/total always, the rest when not zero. */
function summary(count: (status: string) => number, total: number) {
  const parts = [`${count('done')}/${total} done`];
  for (const s of ['running', 'waiting', 'escalated']) if (count(s)) parts.push(`${count(s)} ${s}`);
  return parts.join(' · ');
}

function BatchRow({
  batch,
  onChange,
  onDelete,
}: {
  batch: Row;
  onChange: (batch: Row) => void;
  onDelete?: (id: string) => void;
}) {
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
  const open = isOpen(batch);
  const percent = total ? Math.round((count('done') / total) * 100) : 0;
  return (
    <article
      aria-label={`Batch ${batch.name}`}
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 text-label ${open ? 'bg-panel py-1.5' : 'bg-transparent py-1 text-muted'}`}
    >
      <b className="font-medium">{batch.name}</b>
      <Badge variant={badge[batch.status as keyof typeof badge]}>{batch.status}</Badge>
      {open && (
        <div
          role="meter"
          aria-label={`${batch.name} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="relative h-1.5 w-24 overflow-hidden rounded-pill bg-panel-2"
        >
          <div
            className="absolute inset-y-0 left-0 bg-status-working"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <span className="font-mono text-muted">{summary(count, total)}</span>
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
      {!open && onDelete && (
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto"
          aria-label={`Delete batch ${batch.name}`}
          disabled={loading}
          onClick={() =>
            void act(async () => {
              await request(`/batches/${batch.id}`, undefined, 'DELETE');
              onDelete(batch.id);
            })
          }
        >
          <Trash2 size={14} />
        </Button>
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
