'use client';
import { GitBranch, Target } from 'lucide-react';
import { taskKey } from './task-key';
import { label, short } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;
export const taskStatuses = ['new', 'in_progress', 'blocked', 'review', 'done'];
/** dataTransfer type for dragging a task between columns. */
export const TASK_DRAG = 'application/x-crewfloor-task';

/**
 * Compact board card (#189): code, title, goal and run count. Clicking opens
 * the task drawer; dragging it onto another column changes its status.
 */
export function TaskCard({ task, onOpen }: { task: Row; onOpen: () => void }) {
  const { snapshot } = useWorkspace();
  const runs = snapshot.runs.filter((r) => r.taskId === task.id);
  const goal = task.goalId && snapshot.goals.find((g) => g.id === task.goalId);
  const latest = runs[0];
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TASK_DRAG, task.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={onOpen}
      aria-label={`Open task ${task.title}`}
      className="task-card"
    >
      <span className="task-code">{taskKey(task) ?? `TASK · ${short(task.id)}`}</span>
      <h3>{task.title}</h3>
      {goal && (
        <span className="task-chip">
          <Target size={12} /> {goal.title}
        </span>
      )}
      {runs.length > 0 && (
        <span className="task-meta">
          <GitBranch size={12} /> {runs.length} {runs.length === 1 ? 'run' : 'runs'}
          {latest && <span className={`badge ${latest.status}`}>{label(latest.status)}</span>}
        </span>
      )}
    </button>
  );
}
