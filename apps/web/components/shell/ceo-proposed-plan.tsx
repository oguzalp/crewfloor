'use client';
import { useState } from 'react';
import { Button } from '../ui/button';
import {
  assignee,
  canConfirm,
  createLabel,
  editTask,
  existingLabel,
  removeTask,
  templateLabel,
  type CeoPlan,
} from './lib/ceo';
import { TaskLink } from '../tasks/task-link';
import { useWorkspace } from './workspace';

export type Post = (action: string, body?: object, message?: string) => Promise<void>;
type Props = { plan: CeoPlan; disabled: boolean; post: Post };

const inputClass = 'rounded-control border border-line bg-bg-2 px-2 py-1';

/** The confirm card of a task plan: edit or remove its tasks and the agents it hires (#158). */
export function ProposedPlan({ plan, disabled, post }: Props) {
  const { snapshot } = useWorkspace();
  const [tasks, setTasks] = useState(plan.tasks);
  const [hires, setHires] = useState(plan.hires);
  const named = hires.every((h) => h.name.trim());
  return (
    <>
      {plan.reason && <p className="text-xs text-muted">Needs your confirmation: {plan.reason}.</p>}
      {hires.length > 0 && (
        <ul aria-label="Agents to hire" className="flex flex-col gap-2">
          {hires.map((h) => {
            const used = tasks.some((t) => t.agentOrRole === h.key);
            return (
              <li key={h.key} className="flex items-center gap-2 text-xs">
                <span className="text-faint">Hire {templateLabel(h)}</span>
                <input
                  aria-label={`Name of the new ${templateLabel(h)}`}
                  className={`${inputClass} min-w-0 flex-1 text-sm`}
                  value={h.name}
                  onChange={(e) =>
                    setHires(
                      hires.map((x) => (x.key === h.key ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Do not hire ${h.name}`}
                  disabled={used}
                  title={used ? 'A task below is for this agent' : undefined}
                  onClick={() => setHires(hires.filter((x) => x.key !== h.key))}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <ol className="flex flex-col gap-2">
        {tasks.map((t, i) => (
          <li key={i} className="flex flex-col gap-1 rounded-control border border-line p-2">
            {t.taskId ? (
              <p className="text-sm">
                {t.title}{' '}
                <span className="text-xs text-faint">
                  · <TaskLink task={{ id: t.taskId }}>{existingLabel(t)}</TaskLink>
                </span>
              </p>
            ) : (
              <input
                aria-label={`Task ${i + 1} title`}
                className={`${inputClass} text-sm`}
                value={t.title}
                onChange={(e) => setTasks(editTask(tasks, i, { title: e.target.value }))}
              />
            )}
            <textarea
              aria-label={`Task ${i + 1} brief`}
              rows={2}
              className={`${inputClass} text-xs`}
              value={t.brief}
              onChange={(e) => setTasks(editTask(tasks, i, { brief: e.target.value }))}
            />
            <div className="flex items-center justify-between text-xs text-faint">
              For {assignee(t, snapshot.agents, hires)}
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove task ${i + 1}`}
                onClick={() => setTasks(removeTask(tasks, i))}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void post('dismiss')}
        >
          Dismiss
        </Button>
        <Button
          size="sm"
          disabled={disabled || !canConfirm(tasks) || !named}
          onClick={() =>
            void post(
              'confirm',
              {
                tasks,
                ...(plan.hires.length && { hires: hires.map(({ key, name }) => ({ key, name })) }),
              },
              hires.length ? 'Agents hired and tasks created' : 'Tasks created',
            )
          }
        >
          {createLabel(tasks.length, hires.length)}
        </Button>
      </div>
    </>
  );
}
