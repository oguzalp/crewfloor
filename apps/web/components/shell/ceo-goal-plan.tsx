'use client';
import { useEffect, useState } from 'react';
import { skipReasons } from '../tasks/batch-preview';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { Field } from './common';
import { parallelLimit, type CeoPlan, type GoalPlan } from './lib/ceo';
import { TaskLink } from '../tasks/task-link';
import { useWorkspace } from './workspace';

type Row = Record<string, any>;
type Preview = { tasks: Row[]; skipped: Row[] };
type Post = (action: string, body?: object, message?: string) => Promise<void>;

/** The confirm card of a goal run (#156): what would run, in which workflow, how many at once. */
export function ProposedGoal({
  plan,
  goal,
  disabled,
  post,
}: {
  plan: CeoPlan;
  goal: GoalPlan;
  disabled: boolean;
  post: Post;
}) {
  const { request, setError } = useWorkspace();
  const [workflows, setWorkflows] = useState<Row[]>([]);
  const [workflowId, setWorkflowId] = useState(goal.workflowId ?? '');
  const [parallel, setParallel] = useState(String(goal.maxParallel));
  // Keyed by workflow, so an answer for an earlier choice is never shown for the current one.
  const [answer, setAnswer] = useState<{ for: string; preview?: Preview; error?: string }>();

  useEffect(() => {
    request('/workflows').then(
      (all: Row[]) =>
        setWorkflows(
          all.filter((w) => w.enabled && !w.singleAgentId && w.projectId === plan.projectId),
        ),
      (e: Error) => setError(e.message),
    );
  }, [request, setError, plan.projectId]);
  useEffect(() => {
    if (!workflowId) return;
    let stale = false;
    request(`/ceo/plans/${plan.id}/goal-preview?workflowId=${workflowId}`).then(
      (preview: Preview) => !stale && setAnswer({ for: workflowId, preview }),
      // Kept on the card: it says why this goal cannot run, such as "Only an active goal can run".
      (e: Error) => !stale && setAnswer({ for: workflowId, error: e.message }),
    );
    return () => {
      stale = true;
    };
  }, [request, plan.id, workflowId]);

  const current = answer?.for === workflowId ? answer : undefined;
  const maxParallel = parallelLimit(parallel);
  return (
    <>
      {plan.reason && <p className="text-xs text-muted">Needs your confirmation: {plan.reason}.</p>}
      <div className="flex flex-col gap-2 rounded-control border border-line p-2">
        <p className="text-sm">
          Run goal <b className="font-medium">{goal.title}</b>
        </p>
        <Field label="Workflow">
          <SelectField
            aria-label="Workflow"
            value={workflowId}
            onChange={(e) => setWorkflowId(e.target.value)}
          >
            {!workflowId && <option value="">Choose a workflow</option>}
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </SelectField>
        </Field>
        <Field label="Parallel limit">
          <input
            type="number"
            min={1}
            max={10}
            value={parallel}
            onChange={(e) => setParallel(e.target.value)}
          />
        </Field>
        {current?.error && (
          <p role="alert" className="text-xs text-status-stopped">
            {current.error}
          </p>
        )}
        {current?.preview && <GoalTasks preview={current.preview} />}
      </div>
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
          disabled={disabled || !current?.preview || !maxParallel}
          onClick={() =>
            void post('confirm', { goal: { workflowId, maxParallel } }, 'Goal run started')
          }
        >
          Run goal
        </Button>
      </div>
    </>
  );
}

function GoalTasks({ preview }: { preview: Preview }) {
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p className="text-muted">
        {preview.tasks.length} to run · {preview.skipped.length} skipped
      </p>
      <ol aria-label="Start order" className="flex list-decimal flex-col gap-1 pl-5">
        {preview.tasks.map((t) => (
          <li key={t.id}>
            <TaskLink task={{ id: t.id }}>{t.title}</TaskLink>
          </li>
        ))}
      </ol>
      {preview.skipped.length > 0 && (
        <ul aria-label="Skipped" className="flex flex-col gap-1 text-muted">
          {preview.skipped.map((t) => (
            <li key={t.id}>
              {t.title}: {skipReasons[t.reason] ?? t.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
