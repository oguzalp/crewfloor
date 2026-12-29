'use client';
import { useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { BatchActions, BatchState } from './batch-state';
import { summary } from './batch-summary';
import { isOpen, type Batches } from './use-batches';

type Row = Record<string, any>;

/** Under the goals: the runs that belong to no goal, and every past one, folded. */
export function BacklogRuns({ batches, setBatches }: Batches) {
  const { act, request, loading, snapshot, selectedProject } = useWorkspace();
  const [pastOpen, setPastOpen] = useState(false);
  const goals = new Set(snapshot.goals.map((g) => g.id));
  const active = batches.filter((b) => isOpen(b) && !goals.has(b.filter?.goalId));
  const past = batches.filter((b) => b.status === 'done' || b.status === 'cancelled');
  if (!active.length && !past.length) return null;
  const replace = (next: Row) => setBatches((all) => all.map((b) => (b.id === next.id ? next : b)));
  const drop = (id: string) => setBatches((all) => all.filter((b) => b.id !== id));
  const clearPast = () => {
    const n = past.length;
    if (!confirm(`Delete ${n} past ${n === 1 ? 'batch' : 'batches'}? Their tasks and runs stay.`))
      return;
    void act(async () => {
      // The bulk call clears every project's batches; with one project shown, only the listed go.
      if (selectedProject)
        await Promise.all(past.map((b) => request(`/batches/${b.id}`, undefined, 'DELETE')));
      else await request('/batches', undefined, 'DELETE');
      setBatches((all) => all.filter((b) => !past.includes(b)));
      setPastOpen(false);
    }, 'Past batches deleted');
  };
  return (
    <section aria-label="Backlog batches" className="flex flex-col gap-1.5">
      {active.length > 0 && <h2 className="text-sm font-semibold">Backlog runs</h2>}
      {active.map((batch) => (
        <BatchRow key={batch.id} batch={batch} onChange={replace} />
      ))}
      {past.length > 0 && (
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
      )}
      {past.length > 0 && pastOpen && (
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
    </section>
  );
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
  const { act, request, loading } = useWorkspace();
  const count = (status: string) => batch.counts[status] ?? 0;
  const total = batch.items.length - count('skipped');
  const open = isOpen(batch);
  const percent = total ? Math.round((count('done') / total) * 100) : 0;
  const remove = () =>
    void act(async () => {
      await request(`/batches/${batch.id}`, undefined, 'DELETE');
      onDelete?.(batch.id);
    });
  return (
    <article
      aria-label={`Batch ${batch.name}`}
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 text-label ${open ? 'bg-panel py-1.5' : 'bg-transparent py-1 text-muted'}`}
    >
      <b className="font-medium">{batch.name}</b>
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
      <BatchState batch={batch} />
      {open ? (
        <BatchActions batch={batch} onChange={onChange} />
      ) : (
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto"
          aria-label={`Delete batch ${batch.name}`}
          disabled={loading}
          onClick={remove}
        >
          <Trash2 size={14} />
        </Button>
      )}
    </article>
  );
}
