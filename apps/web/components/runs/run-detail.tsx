'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GitBranch, Loader2, Square } from 'lucide-react';
import { Button } from '../ui/button';
import { ProviderIcon, StatusBadge } from '../shell/common';
import { ended, short } from '../shell/lib/format';
import { findProject } from '../shell/lib/snapshot';
import { useOpenApprovals } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { DeliverableList } from '../deliverables/deliverable-list';
import { ContinueForm } from './continue-form';
import { RunChanges } from './run-changes';
import { RunConversation } from './run-conversation';
import { RunNotes } from './run-notes';
import { RunPlan } from './run-plan';
import { CHANGES_ID } from './run-result';
import { RunUsageTable } from './run-usage-table';
import { TechnicalLog } from './technical-log';
import { useRun } from './use-run';

/** A run's page: its conversation first, then what it changed, its usage and the raw log. */
export function RunDetail({ id }: { id: string }) {
  const { snapshot, act, request } = useWorkspace();
  const reviewApprovals = useOpenApprovals();
  const router = useRouter();
  const { details, missing, reload, loadOlder } = useRun(id);

  if (missing)
    return (
      <div className="empty-state">
        <p>This run does not exist (or was deleted).</p>
        <Link className="text-accent hover:underline" href="/runs">
          Back to runs
        </Link>
      </div>
    );
  if (!details)
    return (
      <div className="empty-state">
        <Loader2 className="spin" />
      </div>
    );

  const { run, events, usage, deliverables, newerRunId } = details;
  const task = snapshot.tasks.find((t) => t.id === run.taskId);
  const projectName = findProject(snapshot, run.projectId)?.name || 'Project';

  return (
    <div className="run-detail">
      <div className="run-detail-header">
        <ProviderIcon name={run.provider} />
        <div>
          <h3>{task?.title ?? run.prompt.trim().split('\n')[0]}</h3>
          <small>
            {projectName} · {short(run.id)}
          </small>
        </div>
        <StatusBadge status={run.status} />
      </div>
      <div className="run-actions">
        {!ended(run.status) && (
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
        {ended(run.status) && run.input?.workflowInstanceId && (
          <Link className="text-sm text-accent hover:underline" href="/workflows">
            Workflow step: retry it from the workflow
          </Link>
        )}
        {ended(run.status) && !run.input?.workflowInstanceId && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void act(
                async () => {
                  const next = await request(`/runs/${run.id}/retry`, {});
                  if (next?.id) router.push(`/runs/${next.id}`);
                },
                run.conversationId ? 'Message sent again' : 'Fresh retry queued',
              )
            }
          >
            {run.conversationId ? 'Send again in the chat' : 'Retry in a new worktree'}
          </Button>
        )}
        {ended(run.status) && (
          // #286: out of Runs, Office and task cards; usage and budgets still count it.
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void act(
                () => request(`/runs/${run.id}/${run.archivedAt ? 'unarchive' : 'archive'}`, {}),
                run.archivedAt ? 'Run restored' : 'Run archived',
              )
            }
          >
            {run.archivedAt ? 'Restore run' : 'Archive run'}
          </Button>
        )}
        {snapshot.approvals.some((a) => a.runId === run.id) && (
          <Button size="sm" onClick={reviewApprovals}>
            Review approvals
          </Button>
        )}
      </div>
      {!!deliverables?.length && (
        <section className="run-reply" aria-label="Deliverables">
          <h4 className="text-sm font-semibold">Deliverables</h4>
          <DeliverableList items={deliverables} onDecided={reload} />
        </section>
      )}
      {run.worktree && (
        <div className="worktree-path">
          <GitBranch size={14} />
          <code>{run.worktree}</code>
        </div>
      )}
      <RunPlan run={run} hasPlan={!!deliverables?.some((d) => d.plan)} />
      <RunNotes run={run} />
      <RunConversation key={`chat-${run.id}`} details={details} loadOlder={loadOlder} />
      {ended(run.status) && run.sessionId && <ContinueForm runId={run.id} />}
      <div id={CHANGES_ID}>
        <RunChanges key={run.id} run={run} events={events} newerRunId={newerRunId ?? null} />
      </div>
      <div className="run-section-title">USAGE</div>
      <RunUsageTable usage={usage} />
      <TechnicalLog events={events} />
    </div>
  );
}
