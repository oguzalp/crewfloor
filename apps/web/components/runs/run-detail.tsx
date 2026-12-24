'use client';
import { ProviderLimitAlert } from '../settings/plan-usage';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Deliverable, RunUsageSummary } from '@crewfloor/shared';
import { GitBranch, Loader2, Square } from 'lucide-react';
import { Button } from '../ui/button';
import { ProviderIcon, StatusBadge } from '../shell/common';
import { ended, short } from '../shell/lib/format';
import { useOpenApprovals } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { ContinueForm } from './continue-form';
import { RunPrompt } from './run-prompt';
import { StepReportSection } from './step-report';
import { RunChanges } from './run-changes';
import { RunSections } from './run-sections';
import { RunWaiting } from './run-waiting';
import { DecidedApprovals, type DecidedApproval } from './decided-approvals';
import { DeliverableList } from '../deliverables/deliverable-list';
import { RunTests, type RunTestSuite } from './run-tests';
import { Markdown } from '../ui/markdown';
import { findProject } from '../shell/lib/snapshot';

type Row = Record<string, any>;

// The classic run modal (manager.tsx "Run workspace") as a routed pane, polled every 2 s.
export function RunDetail({ id }: { id: string }) {
  const { snapshot, act, request, setError } = useWorkspace();
  const reviewApprovals = useOpenApprovals();
  const router = useRouter();
  const [details, setDetails] = useState<{
    run: Row;
    events: Row[];
    usage?: RunUsageSummary;
    approvals?: DecidedApproval[];
    tests?: RunTestSuite[];
    deliverables?: Deliverable[];
    newerRunId?: string | null;
  } | null>(null);

  // A decision on a file shows at once, not at the next poll.
  const reload = () => request(`/runs/${id}`).then(setDetails, (e: Error) => setError(e.message));

  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    // Every 2 s while the run is live, every 15 s once it ended (late events still arrive);
    // an unknown run stops polling.
    const load = async () => {
      try {
        const result = await request(`/runs/${id}`);
        if (!alive) return;
        setDetails(result);
        timer = setTimeout(load, ended(result.run.status) ? 15000 : 2000);
      } catch (e: any) {
        if (!alive) return;
        if (e.status === 404) return setMissing(id);
        setError(e.message);
        timer = setTimeout(load, 5000);
      }
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, request, setError]);

  if (missing === id)
    return (
      <div className="empty-state">
        <p>This run does not exist (or was deleted).</p>
        <Link className="text-accent hover:underline" href="/runs">
          Back to runs
        </Link>
      </div>
    );
  if (!details || details.run.id !== id)
    return (
      <div className="empty-state">
        <Loader2 className="spin" />
      </div>
    );

  const { run, events, usage, approvals, tests, deliverables, newerRunId } = details;
  const projectName = findProject(snapshot, run.projectId)?.name || 'Project';

  return (
    <div className="run-detail">
      <div className="run-detail-header">
        <ProviderIcon name={run.provider} />
        <div>
          <RunPrompt prompt={run.prompt} />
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
      <DecidedApprovals approvals={approvals} />
      <RunTests tests={tests} />
      {!!deliverables?.length && (
        <section className="run-reply" aria-label="Deliverables">
          <h4 className="text-sm font-semibold">Deliverables</h4>
          <DeliverableList items={deliverables} onDecided={() => void reload()} />
        </section>
      )}
      {run.worktree && (
        <div className="worktree-path">
          <GitBranch size={14} />
          <code>{run.worktree}</code>
        </div>
      )}
      {run.reason === 'budget' && (
        <div className={run.status === 'queued' ? 'alert' : 'alert error'}>
          {run.status === 'queued' ? (
            <>
              Waiting on a budget. Allow it in Approvals or raise the limit on{' '}
              <Link href="/budget">Budget</Link>.
            </>
          ) : (
            'Stopped: budget cap reached'
          )}
        </div>
      )}
      <RunWaiting run={run} />
      <ProviderLimitAlert run={run} />
      {run.error && <div className="alert error">{run.error}</div>}
      {run.report && <StepReportSection report={run.report} />}
      {/* #20: the agent's final answer, stored at the run's end; the timeline only has fragments. */}
      {ended(run.status) && run.reply && (
        <section className="run-reply" aria-label="Result">
          <h4 className="text-sm font-semibold">Result</h4>
          <Markdown text={run.reply} />
        </section>
      )}
      <RunSections events={events} usage={usage} />
      <RunChanges key={run.id} run={run} events={events} newerRunId={newerRunId ?? null} />
      {ended(run.status) && run.sessionId && <ContinueForm runId={run.id} />}
    </div>
  );
}
