'use client';
import { taskPriorities, taskPriorityLabels, type TaskPriority } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { cn } from '../ui/utils';

type Row = Record<string, any>;

/** Three bars, more of them filled the sooner the task starts; Urgent is also red. */
export function PriorityIcon({ priority }: { priority: TaskPriority }) {
  return (
    <svg className="priority-icon" data-priority={priority} viewBox="0 0 14 12" aria-hidden>
      <rect x="0" y="7" width="3" height="5" rx="1" />
      <rect x="5" y="4" width="3" height="8" rx="1" />
      <rect x="10" y="0" width="3" height="12" rx="1" />
    </svg>
  );
}

export const priorityOptions = taskPriorities.map((p) => (
  <option key={p} value={p}>
    <PriorityIcon priority={p} /> {taskPriorityLabels[p]}
  </option>
));

/** #227: changes a task's priority where the task is shown; `compact` leaves only the bars. */
export function PrioritySelect({ task, compact = false }: { task: Row; compact?: boolean }) {
  const { act, request } = useWorkspace();
  const name = taskPriorityLabels[task.priority as TaskPriority];
  return (
    <SelectField
      aria-label={`Priority of ${task.title}${compact ? `: ${name}` : ''}`}
      title={compact ? `Priority: ${name}` : undefined}
      className={cn('priority-select', compact && 'priority-compact')}
      value={task.priority}
      onChange={(e) =>
        void act(() => request(`/tasks/${task.id}`, { priority: e.target.value }, 'PATCH'))
      }
    >
      {priorityOptions}
    </SelectField>
  );
}
