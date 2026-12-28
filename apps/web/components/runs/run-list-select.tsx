'use client';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';

/** The foot of the list while selecting: archives the picked runs, or every finished one (#223). */
export function RunListSelect({
  picked,
  finished,
  onPickAll,
  onDone,
}: {
  picked: Set<string>;
  finished: string[];
  onPickAll: (ids: string[]) => void;
  onDone: () => void;
}) {
  const { act, request, loading, selectedProject } = useWorkspace();
  const archived = (r: { archived: number }) =>
    `Archived ${r.archived} ${r.archived === 1 ? 'run' : 'runs'}`;
  const archivePicked = () =>
    void act(async () => {
      const result = await request('/runs/archive', { ids: [...picked] });
      onDone();
      return result;
    }, archived);
  const archiveEvery = () => {
    const where = selectedProject ? 'of this project' : 'of every project';
    if (!confirm(`Archive every finished run ${where}, also those not in the list?`)) return;
    void act(async () => {
      const body = selectedProject ? { projectId: selectedProject } : {};
      const result = await request('/runs/archive-finished', body);
      onDone();
      return result;
    }, archived);
  };
  const all = finished.length > 0 && finished.every((id) => picked.has(id));
  return (
    <div className="run-select">
      <Button disabled={loading || !picked.size} onClick={archivePicked}>
        Archive {picked.size} {picked.size === 1 ? 'run' : 'runs'}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!finished.length}
        onClick={() => onPickAll(all ? [] : finished)}
      >
        {all ? 'Clear selection' : `Select all finished (${finished.length})`}
      </Button>
      <Button variant="ghost" size="sm" disabled={loading} onClick={archiveEvery}>
        Archive every finished run…
      </Button>
      <p className="text-xs text-muted">Archived runs still count in usage and budgets.</p>
    </div>
  );
}
