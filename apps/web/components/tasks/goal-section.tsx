'use client';
import { ChevronRight, Columns3, Play, Plus, Trash2 } from 'lucide-react';
import { goalStatusSchema } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { BatchActions, BatchState } from './batch-state';
import { TaskLink } from './task-link';
import { PrioritySelect } from './task-priority';
import { TaskRun } from './task-run';
import { TaskWaits } from './task-waits';
import { NO_GOAL, type GoalGroup } from './task-views';

type Row = Record<string, any>;
type Props = {
  group: GoalGroup;
  /** The search left some tasks out, so the group's own count is not the goal's. */
  searching: boolean;
  batch?: Row;
  open: boolean;
  onToggle: () => void;
  onRun: () => void;
  onBatch: (batch: Row) => void;
  onAddTask: () => void;
  onBoard: (goalId: string) => void;
};

/** #226: one goal as a milestone: progress and run state in its line, its tasks under it. */
export function GoalSection(props: Props) {
  const { group, batch, open } = props;
  const { snapshot } = useWorkspace();
  const { goal, tasks } = group;
  const title = goal?.title ?? 'No goal';
  const project = snapshot.projects.find((p) => p.id === goal?.projectId);
  // The API counts archived tasks too; they are off the page, so the goal says how many.
  const all = goal ? snapshot.tasks.filter((t) => t.goalId === goal.id).length : tasks.length;
  const archived = goal ? goal.taskCount - all : 0;
  const facts = [project?.name, goal?.targetDate && `due ${goal.targetDate}`].filter(Boolean);
  return (
    <section aria-label={goal ? `Goal ${title}` : title} className="goal">
      <div className="goal-line">
        <button type="button" className="goal-toggle" aria-expanded={open} onClick={props.onToggle}>
          <ChevronRight size={14} aria-hidden data-open={open || undefined} />
          <h2>{title}</h2>
          {facts.length > 0 && <small>{facts.join(' · ')}</small>}
        </button>
        {goal ? <GoalProgress goal={goal} /> : <span className="goal-count">{tasks.length}</span>}
        {goal && goal.status !== 'active' && (
          <span className="task-chip">{label(goal.status)}</span>
        )}
        {goal && !batch && goal.status === 'active' && goal.doneCount < goal.taskCount && (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Run goal ${title}`}
            title="Run its open tasks through a workflow or with one agent"
            onClick={props.onRun}
          >
            <Play size={12} /> Run goal
          </Button>
        )}
      </div>
      {batch && (
        <div className="goal-batch">
          <BatchState batch={batch} />
          <BatchActions batch={batch} onChange={props.onBatch} />
        </div>
      )}
      {open && (
        <div className="goal-body">
          {goal?.description && <p className="goal-why">{goal.description}</p>}
          <ul aria-label={`Tasks of ${title}`}>
            {tasks.map((task) => (
              <GoalTask key={task.id} task={task} />
            ))}
          </ul>
          {!tasks.length && (
            <p className="goal-why">{props.searching ? 'No task matches.' : 'No tasks yet.'}</p>
          )}
          {archived > 0 && (
            <p className="goal-why">
              {archived} archived {archived === 1 ? 'task is' : 'tasks are'} not listed.
            </p>
          )}
          <div className="goal-actions">
            {goal && (
              <Button size="sm" variant="ghost" onClick={props.onAddTask}>
                <Plus size={12} /> Add task
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => props.onBoard(goal?.id ?? NO_GOAL)}>
              <Columns3 size={12} /> Show on board
            </Button>
            {goal && <GoalSettings goal={goal} />}
          </div>
        </div>
      )}
    </section>
  );
}

function GoalProgress({ goal }: { goal: Row }) {
  const percent = goal.taskCount ? Math.round((goal.doneCount / goal.taskCount) * 100) : 0;
  return (
    <>
      <div
        role="meter"
        aria-label={`${goal.title} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="goal-meter"
      >
        <div style={{ width: `${percent}%` }} />
      </div>
      <span className="goal-count">
        {goal.doneCount}/{goal.taskCount} done
      </span>
    </>
  );
}

function GoalTask({ task }: { task: Row }) {
  return (
    <li className="goal-task">
      <span className="task-dot" data-status={task.status} aria-hidden />
      <PrioritySelect task={task} compact />
      <TaskLink task={task} />
      <TaskLink task={task} label={`Open task ${task.title}`} className="truncate">
        {task.title}
      </TaskLink>
      <span className="goal-task-state">
        <TaskWaits task={task} />
        <TaskRun taskId={task.id} />
        <span className="goal-task-status">{label(task.status)}</span>
      </span>
    </li>
  );
}

function GoalSettings({ goal }: { goal: Row }) {
  const { act, request } = useWorkspace();
  const remove = () => {
    if (!confirm(`Delete the goal «${goal.title}»? Its tasks stay, without a goal.`)) return;
    void act(() => request(`/goals/${goal.id}`, undefined, 'DELETE'), 'Goal deleted');
  };
  return (
    <span className="ml-auto flex items-center gap-2">
      <SelectField
        aria-label={`Status of goal ${goal.title}`}
        value={goal.status}
        onChange={(e) =>
          void act(() => request(`/goals/${goal.id}`, { status: e.target.value }, 'PATCH'))
        }
      >
        {goalStatusSchema.options.map((s) => (
          <option key={s} value={s}>
            {label(s)}
          </option>
        ))}
      </SelectField>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Delete goal ${goal.title}`}
        title="Delete goal"
        onClick={remove}
      >
        <Trash2 size={14} />
      </Button>
    </span>
  );
}
