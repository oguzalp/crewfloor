'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { BacklogRuns } from './backlog-runs';
import { GoalDialog } from './goal-dialog';
import { GoalSection } from './goal-section';
import { RunBacklogDialog } from './run-backlog-dialog';
import { groupByGoal, NO_GOAL } from './task-views';
import { isOpen, type Batches } from './use-batches';

type Row = Record<string, any>;

/** #226: every goal with its tasks and its run, then the runs that belong to no goal. */
export function GoalsView({
  tasks,
  goalId,
  searching,
  batches,
  onAddTask,
  onBoard,
}: {
  tasks: Row[];
  goalId: string;
  searching: boolean;
  batches: Batches;
  onAddTask: (goalId: string) => void;
  onBoard: (goalId: string) => void;
}) {
  const { snapshot } = useWorkspace();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const batchOf = (goal: Row | null) =>
    goal ? batches.batches.find((b) => isOpen(b) && b.filter?.goalId === goal.id) : undefined;
  const groups = groupByGoal(tasks, snapshot.goals).filter(
    ({ goal, tasks: mine }) =>
      (!goalId || goalId === (goal?.id ?? NO_GOAL)) && (!searching || mine.length > 0),
  );
  const replace = (next: Row) =>
    batches.setBatches((all) => all.map((b) => (b.id === next.id ? next : b)));
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group, i) => {
        const id = group.goal?.id ?? NO_GOAL;
        const batch = batchOf(group.goal);
        // Until you choose: the first goal, one that runs, and what a search or the filter found.
        const open = toggled[id] ?? (searching || !!goalId || !!batch || (i === 0 && !!group.goal));
        return (
          <GoalSection
            key={id}
            group={group}
            searching={searching}
            batch={batch}
            open={open}
            onToggle={() => setToggled((all) => ({ ...all, [id]: !open }))}
            onRun={() => setRunId(id)}
            onBatch={replace}
            onAddTask={() => onAddTask(id)}
            onBoard={onBoard}
          />
        );
      })}
      {!groups.length && (
        <p className="subtle">{searching ? 'No task matches.' : 'No goals yet.'}</p>
      )}
      {goalId !== NO_GOAL && !searching && (
        <Button variant="outline" className="self-start" onClick={() => setCreating(true)}>
          <Plus size={14} /> New goal
        </Button>
      )}
      <BacklogRuns {...batches} />
      <GoalDialog open={creating} onClose={() => setCreating(false)} />
      <RunBacklogDialog
        // Remount per goal, so the dialog starts in its project.
        key={runId}
        open={!!runId}
        goal={snapshot.goals.find((g) => g.id === runId)}
        onClose={() => setRunId(null)}
      />
    </div>
  );
}
