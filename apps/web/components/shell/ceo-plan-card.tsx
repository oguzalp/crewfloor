'use client';
import { useState } from 'react';
import { ProposedGoal } from './ceo-goal-plan';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  assignee,
  canConfirm,
  createLabel,
  editTask,
  existingLabel,
  removeTask,
  startedTitles,
  type CeoPlan,
} from './lib/ceo';
import { useWorkspace } from './workspace';

type Props = { plan: CeoPlan; onChange: () => Promise<void> };
type Undone = { cancelled: number; started: string[] };

/** One CEO plan: a confirm card while proposed, else what happened to it, with Undo. */
export function CeoPlanCard({ plan, onChange }: Props) {
  const { act, request, loading } = useWorkspace();
  const [undone, setUndone] = useState<Undone | null>(null);
  const post = (action: string, body = {}, message?: string | ((r: any) => string)) =>
    act(async () => {
      const result = await request(`/ceo/plans/${plan.id}/${action}`, body);
      await onChange();
      return result;
    }, message);
  return (
    <article
      aria-label={plan.message || 'CEO plan'}
      className="flex flex-col gap-2 rounded-card border border-line bg-panel-2 p-3"
    >
      <p className="text-sm font-medium">{plan.message}</p>
      {plan.summary && <p className="text-xs text-muted">{plan.summary}</p>}
      {plan.status === 'proposed' && plan.goal ? (
        <ProposedGoal plan={plan} goal={plan.goal} disabled={loading} post={post} />
      ) : plan.status === 'proposed' ? (
        <ProposedPlan plan={plan} disabled={loading} post={post} />
      ) : (
        <>
          <StatusLine plan={plan} />
          {plan.goal ? (
            <p className="text-xs">Goal {plan.goal.title} · follow its batch on Tasks</p>
          ) : (
            <TaskTitles plan={plan} />
          )}
          {undone && (
            <p role="status" className="text-xs text-muted">
              {plan.goal
                ? `Batch cancelled. ${undone.cancelled} not started, ${undone.started.length} already started and kept.`
                : `Cancelled ${undone.cancelled}.`}
              {!plan.goal &&
                undone.started.length > 0 &&
                ` Already started, kept: ${startedTitles(plan, undone.started).join(', ')}.`}
            </p>
          )}
          {plan.status === 'confirmed' && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() =>
                  void post('undo', {}, (r: Undone) => {
                    setUndone(r);
                    return 'Plan undone';
                  })
                }
              >
                Undo
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

function StatusLine({ plan }: { plan: CeoPlan }) {
  if (plan.status === 'confirmed')
    return (
      <Badge variant="done" className="self-start">
        {plan.auto && plan.source === 'ceo'
          ? 'Created automatically'
          : plan.goal
            ? 'Goal run started'
            : 'Created'}
      </Badge>
    );
  return (
    <Badge variant="idle" className="self-start">
      {plan.status === 'undone' ? 'Undone' : 'Dismissed'}
    </Badge>
  );
}

function TaskTitles({ plan }: { plan: CeoPlan }) {
  const { snapshot } = useWorkspace();
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {plan.tasks.map((t, i) => {
        const skipped = plan.created?.[i]?.skipped;
        return (
          <li key={i}>
            {t.title} <span className="text-faint">· {assignee(t, snapshot.agents)}</span>
            {existingLabel(t) && <span className="text-faint"> · {existingLabel(t)}</span>}
            {skipped && <span className="text-muted"> · left as it was: {skipped}</span>}
          </li>
        );
      })}
    </ul>
  );
}

type Post = (action: string, body?: object, message?: string) => Promise<void>;

function ProposedPlan({ plan, disabled, post }: { plan: CeoPlan; disabled: boolean; post: Post }) {
  const { snapshot } = useWorkspace();
  const [tasks, setTasks] = useState(plan.tasks);
  return (
    <>
      {plan.reason && <p className="text-xs text-muted">Needs your confirmation: {plan.reason}.</p>}
      <ol className="flex flex-col gap-2">
        {tasks.map((t, i) => (
          <li key={i} className="flex flex-col gap-1 rounded-control border border-line p-2">
            {t.taskId ? (
              <p className="text-sm">
                {t.title} <span className="text-xs text-faint">· {existingLabel(t)}</span>
              </p>
            ) : (
              <input
                aria-label={`Task ${i + 1} title`}
                className="rounded-control border border-line bg-bg-2 px-2 py-1 text-sm"
                value={t.title}
                onChange={(e) => setTasks(editTask(tasks, i, { title: e.target.value }))}
              />
            )}
            <textarea
              aria-label={`Task ${i + 1} brief`}
              rows={2}
              className="rounded-control border border-line bg-bg-2 px-2 py-1 text-xs"
              value={t.brief}
              onChange={(e) => setTasks(editTask(tasks, i, { brief: e.target.value }))}
            />
            <div className="flex items-center justify-between text-xs text-faint">
              For {assignee(t, snapshot.agents)}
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
          disabled={disabled || !canConfirm(tasks)}
          onClick={() => void post('confirm', { tasks }, 'Tasks created')}
        >
          {createLabel(tasks.length)}
        </Button>
      </div>
    </>
  );
}
