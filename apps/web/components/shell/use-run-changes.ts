'use client';
import { terminal } from '@crewfloor/shared';
import { useWorkspace } from './workspace';

/** Changes when a run ends or a task moves, not on every 5 s tick: a refetch key for reports. */
export function useRunChanges() {
  const { snapshot } = useWorkspace();
  return (
    snapshot.runs
      .filter((r) => terminal(r.status))
      .map((r) => r.id)
      .join() + snapshot.tasks.map((t) => t.status).join()
  );
}
