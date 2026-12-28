'use client';
import Link from 'next/link';
import { Button } from '../ui/button';
import { StatusBadge } from '../shell/common';
import { TaskLink } from '../tasks/task-link';
import { useWorkspace } from '../shell/workspace';
import type { StepRow } from './workflow-form';

export type InstanceRow = {
  id: string;
  taskId: string;
  currentStepId: string | null;
  currentRunId: string | null;
  status: string;
  reason: string | null;
  loops: Record<string, number>;
  /** In order; the diagram (#129) draws the path from them. */
  handoffs?: { toStepId: string | null; reason: string }[];
  /** #139: the branch runs of the current parallel step, in order. */
  branches?: { branch: string; runId: string; status: string; outcome: string | null }[];
};
export const OPEN = ['running', 'waiting', 'escalated'];

/**
 * One row per instance, newest first; open ones can be cancelled, and a task's latest ended one
 * can run the workflow again (a new instance; the old one stays as history).
 */
export function InstancesTable(props: {
  workflowId: string;
  instances: InstanceRow[];
  steps: StepRow[];
  onChanged: () => void;
}) {
  const { snapshot, act, request, loading } = useWorkspace();
  const cancel = (i: InstanceRow, title: string) => {
    if (!confirm(`Cancel the workflow on «${title}»? Its current step run is cancelled too.`))
      return;
    void act(
      () => request(`/workflows/${props.workflowId}/instances/${i.id}/cancel`, {}),
      'Workflow instance cancelled',
    ).then(props.onChanged);
  };
  const runAgain = (i: InstanceRow) =>
    void act(
      () => request(`/workflows/${props.workflowId}/instances`, { taskId: i.taskId }),
      'Workflow started again',
    ).then(props.onChanged);
  // Instances come oldest first, so the last one per task is its latest.
  const latest = new Map(props.instances.map((i) => [i.taskId, i.id]));
  if (!props.instances.length)
    return <p className="px-4 pb-3 text-sm text-muted">No task has run this workflow yet.</p>;
  return (
    <table className="w-full text-sm" aria-label="Instances">
      <thead className="text-left text-xs text-muted">
        <tr>
          <th className="px-4 py-1 font-normal">Task</th>
          <th className="font-normal">Current step</th>
          <th className="font-normal">Loops used</th>
          <th className="font-normal">Status</th>
          <th className="font-normal">Run</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {[...props.instances].reverse().map((i) => {
          const task = snapshot.tasks.find((t) => t.id === i.taskId);
          const title = task?.title ?? 'Unknown task';
          const loops = Object.values(i.loops).reduce((a, b) => a + b, 0);
          return (
            <tr key={i.id} className="border-t border-line">
              <td className="px-4 py-2">
                {task ? <TaskLink task={{ id: i.taskId }}>{title}</TaskLink> : title}
              </td>
              <td>{props.steps.find((s) => s.id === i.currentStepId)?.name ?? '—'}</td>
              <td className="font-mono">{loops}</td>
              <td>
                <StatusBadge status={i.status} />
                {i.reason && (
                  <span className="ml-2 text-xs text-muted">
                    {/* #66: a merge gate retrying while the pull request's checks run. */}
                    {i.reason === 'checks'
                      ? 'waiting for checks'
                      : i.reason === 'provider_limit'
                        ? 'waiting for the usage limit to reset'
                        : i.reason === 'deliverables'
                          ? 'waiting for you to approve its deliverables'
                          : i.reason}
                  </span>
                )}
              </td>
              <td>
                {i.currentRunId ? (
                  <Link className="text-accent hover:underline" href={`/runs/${i.currentRunId}`}>
                    Open run
                  </Link>
                ) : (
                  '—'
                )}
              </td>
              <td className="pr-4 text-right">
                {OPEN.includes(i.status) && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={loading}
                    onClick={() => cancel(i, title)}
                  >
                    Cancel instance
                  </Button>
                )}
                {!OPEN.includes(i.status) && latest.get(i.taskId) === i.id && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={loading}
                    onClick={() => runAgain(i)}
                  >
                    Run again
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
