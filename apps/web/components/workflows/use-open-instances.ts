'use client';
import { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import type { InstanceRow } from './instance-model';

// Events that move an instance: a step hand-off, a step run's status, an inbox answer.
const MOVES = ['handoff', 'status', 'approval_resolved'];

/**
 * A workflow's open instances; null until the first answer. The live event reloads them at once,
 * the 5 s workspace tick catches anything else. `key` changes when a task starts or finishes.
 */
export function useOpenInstances(workflowId: string) {
  const { request, activity, now, setError } = useWorkspace();
  const [instances, setInstances] = useState<InstanceRow[] | null>(null);
  const reload = useCallback(
    () =>
      request(`/workflows/${workflowId}/instances?state=open`)
        .then(setInstances)
        .catch((e: Error) => setError(e.message)),
    [request, workflowId, setError],
  );
  const tick = `${activity.find((e) => MOVES.includes(e.type))?.id ?? ''}:${now}`;
  useEffect(() => {
    void reload();
  }, [reload, tick]);
  const key = instances && instances.map((i) => i.id).join();
  return { instances, reload, key };
}
