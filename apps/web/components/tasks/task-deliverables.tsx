'use client';
import { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { Deliverable } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { DeliverableList } from '../deliverables/deliverable-list';
import { useAuthUser } from '../settings/use-auth-user';
import { useWorkspace } from '../shell/workspace';

type Answer = { items: Deliverable[]; workflowOpen: boolean };

/**
 * #159: the task's files. Approving them never finishes the task: once all are approved and no
 * workflow will finish it, "Mark as done" is offered.
 */
export function TaskDeliverables({ task }: { task: { id: string; status: string } }) {
  const { request, act, now, loading } = useWorkspace();
  const user = useAuthUser();
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request(`/tasks/${task.id}/deliverables`).then(
        (answer: Answer) => (setData(answer), setError('')),
        (e: Error) => setError(e.message),
      ),
    [request, task.id],
  );
  useEffect(() => {
    void load();
  }, [load, now, loading]);
  if (error) return <p className="subtle">Could not load deliverables: {error}</p>;
  if (!data?.items.length) return null;
  // #188: an approved plan starts the work; it says nothing about the task being done.
  const files = data.items.filter((d) => d.latest && !d.plan);
  const approved = files.length > 0 && files.every((d) => d.state === 'approved');
  const finishable = approved && !data.workflowOpen && task.status !== 'done';
  return (
    <section className="flex flex-col gap-2" aria-label="Deliverables">
      <h3 className="text-sm font-semibold">Deliverables</h3>
      <DeliverableList items={data.items} onDecided={() => void load()} />
      {finishable && user && user.role !== 'viewer' && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted">Everything is approved.</span>
          <Button
            size="sm"
            disabled={loading}
            onClick={() =>
              void act(
                () => request(`/tasks/${task.id}`, { status: 'done' }, 'PATCH'),
                'Task marked as done',
              )
            }
          >
            <Check size={12} /> Mark as done
          </Button>
        </div>
      )}
    </section>
  );
}
