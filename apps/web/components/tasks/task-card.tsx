'use client';
import { Target } from 'lucide-react';
import { useWorkspace } from '../shell/workspace';
import { taskCode } from './task-key';
import { TaskLink } from './task-link';
import { PrioritySelect } from './task-priority';
import { TaskRun } from './task-run';
import { TaskWaits } from './task-waits';

type Row = Record<string, any>;
/** dataTransfer type for dragging a task between columns. */
export const TASK_DRAG = 'application/x-crewfloor-task';

/**
 * Compact board card (#189): number, priority, title, goal, what it waits for and its newest run. The title's
 * link covers the card, so a click anywhere opens the task; dragging it to a column changes its status.
 */
export function TaskCard({ task }: { task: Row }) {
  const { snapshot } = useWorkspace();
  const goal = task.goalId && snapshot.goals.find((g) => g.id === task.goalId);
  return (
    <article
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TASK_DRAG, task.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className="task-card task-card-open"
    >
      <div className="task-card-head">
        <span className="task-code">{taskCode(task)}</span>
        <PrioritySelect task={task} compact />
      </div>
      <h3>
        <TaskLink task={task} label={`Open task ${task.title}`}>
          {task.title}
        </TaskLink>
      </h3>
      {goal && (
        <span className="task-chip">
          <Target size={12} className="shrink-0" /> <span className="truncate">{goal.title}</span>
        </span>
      )}
      <TaskWaits task={task} />
      <TaskRun taskId={task.id} />
    </article>
  );
}
