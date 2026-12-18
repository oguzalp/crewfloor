'use client';
import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { EmptyState } from '../ui/empty-state';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

/** Archived tasks (newest 200), each with Restore; they are not in the snapshot. */
export function ArchivedTasks({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { act, request, setError, loading } = useWorkspace();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    request('/tasks-archived').then(
      (r: Row[]) => alive && setRows(r),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [open, tick, request, setError]);
  const restore = (t: Row) =>
    void act(async () => {
      await request(`/tasks/${t.id}/unarchive`, {});
      setTick((n) => n + 1);
    }, 'Task restored');
  return (
    <Drawer
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title="Archived tasks"
      resizeKey="archived-tasks"
      description="Off the board, triggers and batches; runs and comments are kept."
    >
      <div className="flex flex-col gap-2 p-6">
        {rows?.length === 0 && <EmptyState icon={Archive} title="No archived tasks." />}
        {rows?.map((t) => (
          <div
            key={t.id}
            className="flex items-center justify-between gap-3 border-b border-line py-2"
          >
            <div className="min-w-0">
              <p className="truncate text-sm">{t.title}</p>
              <small className="subtle">{label(t.status)}</small>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              aria-label={`Restore ${t.title}`}
              onClick={() => restore(t)}
            >
              Restore
            </Button>
          </div>
        ))}
      </div>
    </Drawer>
  );
}
