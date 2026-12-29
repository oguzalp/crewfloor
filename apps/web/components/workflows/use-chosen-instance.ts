'use client';
import { useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import type { FinishedTask, InstanceRow } from './instance-model';

/** An instance as the picker lists it. */
export type PathChoice = { id: string; title: string; status: string };

/**
 * #129: whose path the diagram shows. An open instance is live; an ended one is loaded by itself,
 * however old it is. `recent` are the last finished tasks, for the picker.
 */
export function useChosenInstance(
  workflowId: string,
  chosenId: string | undefined,
  open: InstanceRow[] | null,
  version: string | null,
) {
  const { request, setError } = useWorkspace();
  const [recent, setRecent] = useState<PathChoice[]>([]);
  const [ended, setEnded] = useState<InstanceRow | null>(null);
  useEffect(() => {
    if (version === null) return;
    let alive = true;
    request(`/workflows/${workflowId}/finished?limit=20`).then(
      ({ tasks }: { tasks: FinishedTask[] }) =>
        alive && setRecent(tasks.map(({ id, title, status }) => ({ id, title, status }))),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [workflowId, version, request, setError]);
  const live = open?.find((i) => i.id === chosenId);
  const load = !!chosenId && !!open && !live;
  useEffect(() => {
    if (!load) return;
    let alive = true;
    request(`/workflows/${workflowId}/instances/${chosenId}`).then(
      (i: InstanceRow) => alive && setEnded(i),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [load, workflowId, chosenId, request, setError]);
  return { instance: live ?? (ended && ended.id === chosenId ? ended : undefined), recent };
}
