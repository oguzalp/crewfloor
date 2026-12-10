'use client';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import type { WorkflowRow } from './workflow-form';

/**
 * #285: Delete for a workflow that never ran (the API refuses one with history), Archive for one
 * that did, and Restore for an archived one. Archiving keeps every instance as history.
 */
export function WorkflowActions({
  workflow: w,
  ran,
  onChanged,
}: {
  workflow: WorkflowRow;
  ran: boolean;
  onChanged: () => Promise<void>;
}) {
  const { act, request, loading } = useWorkspace();
  const run = (path: string, method: 'POST' | 'DELETE', notice: string) =>
    void act(async () => {
      await request(path, method === 'POST' ? {} : undefined, method);
      await onChanged();
    }, notice);
  const remove = () => {
    if (confirm(`Delete ${w.name}? It never ran, so nothing else is removed.`))
      run(`/workflows/${w.id}`, 'DELETE', `${w.name} deleted`);
  };
  const archive = () => {
    if (confirm(`Archive ${w.name}? It turns off and keeps its history; you can restore it.`))
      run(`/workflows/${w.id}/archive`, 'POST', `${w.name} archived`);
  };
  return (
    <>
      {w.archivedAt && (
        <Button
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => run(`/workflows/${w.id}/unarchive`, 'POST', `${w.name} restored`)}
        >
          Restore
        </Button>
      )}
      {!w.archivedAt && ran && (
        <Button variant="ghost" size="sm" disabled={loading} onClick={archive}>
          Archive
        </Button>
      )}
      {!ran && (
        <Button variant="ghost" size="sm" disabled={loading} onClick={remove}>
          Delete
        </Button>
      )}
    </>
  );
}
