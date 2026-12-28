'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { List, Square } from 'lucide-react';
import { Button } from '../ui/button';
import { StatusBadge } from '../shell/common';
import { ended, short } from '../shell/lib/format';
import { findProject } from '../shell/lib/snapshot';
import { useOpenApprovals } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { TaskLink } from '../tasks/task-link';
import { useRunList } from './run-list-context';

type Row = Record<string, any>;

/** What the run is and what can be done with it, above the conversation. */
export function RunHeader({ run }: { run: Row }) {
  const { snapshot } = useWorkspace();
  const { show } = useRunList();
  const task = snapshot.tasks.find((t) => t.id === run.taskId);
  const agent = snapshot.agents.find((a) => a.id === run.agentId);
  const title = task?.title ?? run.prompt.trim().split('\n')[0];
  return (
    <header className="run-header">
      <Button
        size="icon"
        variant="ghost"
        className="runs-list-toggle"
        aria-label="Show runs"
        title="Show runs"
        onClick={show}
      >
        <List size={18} />
      </Button>
      <div className="run-header-title">
        <h2 title={title}>{title}</h2>
        <small>
          <StatusBadge status={run.status} />
          {task && <TaskLink task={task} className="shrink-0" />}
          <span className="truncate">
            {[
              agent?.name ?? run.provider,
              findProject(snapshot, run.projectId)?.name || 'Project',
              short(run.id),
            ].join(' · ')}
          </span>
        </small>
      </div>
      <RunActions run={run} />
    </header>
  );
}

function RunActions({ run }: { run: Row }) {
  const { snapshot, act, request } = useWorkspace();
  const reviewApprovals = useOpenApprovals();
  const router = useRouter();
  const { reload } = useRunList();
  const over = ended(run.status);
  const archive = async () => {
    await request(`/runs/${run.id}/${run.archivedAt ? 'unarchive' : 'archive'}`, {});
    reload();
  };
  const retry = async () => {
    const next = await request(`/runs/${run.id}/retry`, {});
    if (next?.id) router.push(`/runs/${next.id}`);
  };
  return (
    <div className="run-header-actions">
      {snapshot.approvals.some((a) => a.runId === run.id) && (
        <Button size="sm" onClick={reviewApprovals}>
          Review approvals
        </Button>
      )}
      {!over && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void act(() => request(`/runs/${run.id}/cancel`, {}), 'Cancellation requested')
          }
        >
          <Square size={12} /> Cancel run
        </Button>
      )}
      {/* A workflow step is retried by its workflow (inbox item or Run again), not here. */}
      {over && run.input?.workflowInstanceId && (
        <Link className="text-sm text-accent hover:underline" href="/workflows">
          Workflow step: retry it from the workflow
        </Link>
      )}
      {over && !run.input?.workflowInstanceId && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void act(retry, run.conversationId ? 'Message sent again' : 'Fresh retry queued')
          }
        >
          {run.conversationId ? 'Send again in the chat' : 'Retry in a new worktree'}
        </Button>
      )}
      {over && (
        // #286: out of Runs, Office and task cards; usage and budgets still count it.
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void act(archive, run.archivedAt ? 'Run restored' : 'Run archived')}
        >
          {run.archivedAt ? 'Restore run' : 'Archive run'}
        </Button>
      )}
    </div>
  );
}
