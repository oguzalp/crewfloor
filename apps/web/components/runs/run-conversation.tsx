'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DeliverableList } from '../deliverables/deliverable-list';
import { ProviderLimitAlert } from '../settings/plan-usage';
import { ApprovalBody } from '../shell/approvals-list';
import { ended } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from '../ui/copy-button';
import { answerText, conversationItems, currentCall } from './conversation-model';
import { RunItems } from './run-items';
import { RunNotes } from './run-notes';
import { RunPlan } from './run-plan';
import { RunPrompt } from './run-prompt';
import { RunQuiet } from './run-quiet';
import { RunResult } from './run-result';
import { RunWaiting } from './run-waiting';
import { SessionRun, useSessionRuns } from './session-run';
import { StepReportSection } from './step-report';
import { doingLabel } from './tool-labels';
import type { RunDetails } from './use-run';

/** How near an edge of the conversation counts as being at it, in pixels. */
const NEAR = 80;

/** The run as one conversation: request, words, tools, approvals and the result (#221). */
export function RunConversation({
  details,
  loadOlder,
  reload,
}: {
  details: RunDetails;
  loadOlder: () => Promise<void>;
  reload: () => void;
}) {
  const { snapshot, act, request, loading } = useWorkspace();
  const { run, events, hasOlder, approvals, usage, tests, deliverables } = details;
  const items = useMemo(
    () => conversationItems(run, events, approvals, hasOlder),
    [run, events, approvals, hasOlder],
  );
  const pending = snapshot.approvals.filter((a) => a.runId === run.id);
  const { earlier, later } = useSessionRuns(run.id, `${run.status} ${details.newerRunId ?? ''}`);
  const over = ended(run.status);
  const call = currentCall(items);
  const answer = over ? answerText(items) : '';
  const first = events[0]?.cursor;

  const box = useRef<HTMLDivElement>(null);
  // Distance from the end: kept while older parts load above, 0 = follow what is new.
  const fromEnd = useRef(0);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight - el.clientHeight - fromEnd.current;
  }, [first, earlier.length]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && fromEnd.current < NEAR) el.scrollTop = el.scrollHeight;
  }, [items, pending.length, later.length, over]);

  const older = async () => {
    if (busy) return;
    setBusy(true);
    await loadOlder();
    setBusy(false);
  };
  const onScroll = () => {
    const el = box.current!;
    fromEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (hasOlder && el.scrollTop < NEAR) void older();
  };
  const decide = (id: string, decision: 'allow' | 'deny') =>
    void act(() => request(`/approvals/${id}`, { decision }));

  return (
    <section
      aria-label="Conversation"
      className="run-chat"
      ref={box}
      onScroll={onScroll}
      tabIndex={0}
    >
      <div className="run-chat-column">
        {earlier.map((r) => (
          <SessionRun key={r.id} run={r} />
        ))}
        <RunPrompt prompt={run.prompt} />
        <RunNotes run={run} />
        {hasOlder && (
          <button type="button" className="chat-older" disabled={busy} onClick={() => void older()}>
            {busy ? 'Loading…' : 'Load the earlier part'}
          </button>
        )}
        <RunItems items={items} root={run.worktree} />
        {answer && (
          <div className="run-answer-actions">
            <CopyButton text={answer} label="Copy answer as Markdown" />
          </div>
        )}
        {pending.map((a) => (
          <div key={a.id} className="chat-approval">
            <ApprovalBody approval={a} decide={decide} disabled={loading} />
          </div>
        ))}
        <RunWaiting run={run} />
        <RunQuiet run={run} events={events} />
        <ProviderLimitAlert run={run} />
        {(run.status === 'running' || run.status === 'dispatching') && (
          <p role="status" className="chat-working">
            <Loader2 size={14} className="animate-spin" />
            {call ? doingLabel(call) : 'Thinking…'}
          </p>
        )}
        {run.error && <div className="alert error">{run.error}</div>}
        {run.report && <StepReportSection report={run.report} />}
        <RunPlan run={run} hasPlan={!!deliverables?.some((d) => d.plan)} />
        {!!deliverables?.length && (
          <section className="run-reply" aria-label="Deliverables">
            <h4 className="text-sm font-semibold">Deliverables</h4>
            <DeliverableList items={deliverables} onDecided={reload} />
          </section>
        )}
        {over && (
          <RunResult
            run={run}
            events={events}
            usage={usage}
            tests={tests}
            images={details.images}
          />
        )}
        {later.map((r) => (
          <SessionRun key={r.id} run={r} />
        ))}
      </div>
    </section>
  );
}
