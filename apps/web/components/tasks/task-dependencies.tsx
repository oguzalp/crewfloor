'use client';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { TaskLink } from './task-link';

type Row = Record<string, any>;
type Dependency = {
  ref: string;
  taskId: string | null;
  title: string | null;
  status: string | null;
};

/**
 * What the task waits for before a workflow starts it. A local task's list is edited here (the
 * API refuses a cycle and names it); a tracker task's comes from the tracker and is read-only.
 */
export function TaskDependencies({ task }: { task: Row }) {
  const { snapshot, act, request, setError, loading } = useWorkspace();
  const [deps, setDeps] = useState<Dependency[] | null>(null);
  const [tick, setTick] = useState(0);
  const local = !task.externalId;
  useEffect(() => {
    let alive = true;
    request(`/tasks/${task.id}/dependencies`).then(
      (rows: Dependency[]) => alive && setDeps(rows),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [task.id, tick, request, setError]);
  if (!deps || (!local && !deps.length)) return null;
  const ids = deps.map((d) => d.taskId).filter((id): id is string => !!id);
  const save = (refs: string[], message: string) =>
    void act(async () => {
      await request(`/tasks/${task.id}/dependencies`, { refs }, 'PUT');
      setTick((n) => n + 1);
    }, message);
  const candidates = snapshot.tasks.filter((t) => t.id !== task.id && !ids.includes(t.id));
  return (
    <section className="flex flex-col gap-2" aria-label="Depends on">
      <h3 className="text-sm font-semibold">Depends on</h3>
      {!deps.length && <p className="subtle text-sm">Nothing; a workflow can start it now.</p>}
      {deps.map((d) => (
        <div key={d.ref} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate">
            {d.taskId ? (
              <TaskLink task={{ id: d.taskId }}>{d.title}</TaskLink>
            ) : (
              `${d.ref} (not imported yet)`
            )}
            {d.status && <small className="subtle ml-2">{label(d.status)}</small>}
          </span>
          {local && d.taskId && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remove dependency on ${d.title}`}
              disabled={loading}
              onClick={() =>
                save(
                  ids.filter((id) => id !== d.taskId),
                  'Dependency removed',
                )
              }
            >
              <X size={12} />
            </Button>
          )}
        </div>
      ))}
      {local && candidates.length > 0 && (
        <SelectField
          aria-label="Add a dependency"
          value=""
          disabled={loading}
          onChange={(e) => e.target.value && save([...ids, e.target.value], 'Dependency added')}
        >
          <option value="">Add a task it waits for…</option>
          {candidates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </SelectField>
      )}
    </section>
  );
}
