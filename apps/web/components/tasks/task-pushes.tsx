'use client';
import { useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';

type Push = { id: string; op: string; status: string | null; error: string | null };

const label = (p: Push) =>
  p.status
    ? `Status change to ${p.status.replace('_', ' ')}`
    : p.op === 'link'
      ? 'Pull request link'
      : p.op === 'fields'
        ? 'Title, description or label change'
        : 'Comment';

/** Changes the tracker refused five times, with one Retry for all of them. */
export function TaskPushes({ taskId }: { taskId: string }) {
  const { request, act, now, loading } = useWorkspace();
  const [pushes, setPushes] = useState<Push[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    request(`/tasks/${taskId}/failed-pushes`).then(
      (rows: Push[]) => current && (setPushes(rows), setError('')),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [request, taskId, now, loading]);
  if (error) return <p className="subtle">Could not check unsent changes: {error}</p>;
  if (!pushes.length) return null;
  return (
    <section className="alert error flex flex-col items-start gap-1" aria-label="Not sent">
      <h3 className="text-sm font-semibold">Not sent to the tracker</h3>
      {pushes.map((p) => (
        <p key={p.id}>
          {label(p)}: {p.error}
        </p>
      ))}
      <Button
        size="sm"
        variant="ghost"
        disabled={loading}
        onClick={() =>
          void act(() => request(`/tasks/${taskId}/retry-pushes`, {}), 'Retry requested')
        }
      >
        Retry
      </Button>
    </section>
  );
}
