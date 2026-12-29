'use client';
import { terminal } from '@crewfloor/shared';
import { useBudgetDay } from './use-budget-day';
import { useWorkspace } from './workspace';

/** Changes when a run ends, a task moves or a new day starts, not on every 5 s tick: a refetch key for reports. */
export function useRunChanges() {
  const { snapshot } = useWorkspace();
  const day = useBudgetDay();
  return (
    day +
    snapshot.runs
      .filter((r) => terminal(r.status))
      .map((r) => r.id)
      .join() +
    snapshot.tasks.map((t) => t.status).join()
  );
}
