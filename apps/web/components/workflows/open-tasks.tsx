'use client';
import Link from 'next/link';
import { Button } from '../ui/button';
import { TaskLink } from '../tasks/task-link';
import { useOpenApprovals } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { loopsUsed, openState, sortOpen, type InstanceRow } from './instance-model';
import type { StepRow } from './workflow-form';

/** A workflow's open tasks, those that need you first: where each one is and what it does. */
export function OpenTasks(props: {
  workflowId: string;
  instances: InstanceRow[];
  steps: StepRow[];
  /** Rows to show; all of them without it. */
  limit?: number;
  onChanged: () => void;
}) {
  const { snapshot, act, request, loading } = useWorkspace();
  const openApprovals = useOpenApprovals();
  const rows = sortOpen(props.instances.map((i) => ({ i, state: openState(i, snapshot) })));
  const cancel = (i: InstanceRow, title: string) => {
    if (!confirm(`Cancel the workflow on «${title}»? Its current step run is cancelled too.`))
      return;
    void act(
      () => request(`/workflows/${props.workflowId}/instances/${i.id}/cancel`, {}),
      'Workflow cancelled; the task is under Finished',
    ).then(props.onChanged);
  };
  return (
    <ul aria-label="Open tasks" className="open-tasks">
      {rows.slice(0, props.limit).map(({ i, state }) => {
        const task = snapshot.tasks.find((t) => t.id === i.taskId);
        const title = task?.title ?? 'Unknown task';
        const loops = loopsUsed(i.loops);
        return (
          <li key={i.id} aria-label={title}>
            <span className="open-task-code">{task && <TaskLink task={task} />}</span>
            <span className="open-task-title">
              {task ? (
                <TaskLink task={task} label={`Open task ${title}`}>
                  {title}
                </TaskLink>
              ) : (
                title
              )}
            </span>
            <span className="open-task-step">
              {props.steps.find((s) => s.id === i.currentStepId)?.name ?? '—'}
              {loops > 0 && ` · ${loops} ${loops === 1 ? 'loop' : 'loops'}`}
            </span>
            <span className="open-task-state" data-kind={state.kind} title={i.error ?? undefined}>
              {state.text}
            </span>
            <span className="open-task-actions">
              {state.kind === 'ask' && (
                <button type="button" className="text-link" onClick={openApprovals}>
                  Answer
                </button>
              )}
              {i.currentRunId && (
                <Link className="text-link" href={`/runs/${i.currentRunId}`}>
                  Open run
                </Link>
              )}
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Cancel the workflow on ${title}`}
                disabled={loading}
                onClick={() => cancel(i, title)}
              >
                Cancel
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
