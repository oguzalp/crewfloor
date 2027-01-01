'use client';
import { formatDateTime } from '../../lib/format-date';
import type { KeyboardEvent } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { PermissionCard, RunLine, type Card } from './approval-card';
import { PlanCard } from './plan-card';
import { WorkflowCard } from './workflow-card';
import { QuestionCard } from './question-card';
import { agentQuestions } from '@crewfloor/shared';
import { NoteCard } from '../notes/note-card';
import { noteGroups } from '../notes/note-groups';
import { useMayEditNotes } from '../notes/note-suggestion';
import { budgetName } from './lib/activity';
import { usd } from './lib/format';
import { Empty } from './common';
import { CeoPlanCard } from './ceo-plan-card';
import { useWorkspace } from './workspace';

/**
 * Card-scoped shortcuts: they act only on the focused card itself, so typing in an input or
 * a dialog (portalled out of the card in the DOM) never approves anything.
 */
function onCardKey(e: KeyboardEvent<HTMLUListElement>) {
  const card = e.target as HTMLElement;
  if (!card.dataset.approvalCard || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const next = e.key === 'ArrowDown' ? card.nextElementSibling : card.previousElementSibling;
    (next as HTMLElement | null)?.focus();
    e.preventDefault();
    return;
  }
  const key = e.key.toLowerCase();
  const shortcut = key === 'a' ? (e.shiftKey ? 'shift+a' : 'a') : key === 'r' ? 'r' : null;
  const button = shortcut && card.querySelector<HTMLButtonElement>(`[data-shortcut="${shortcut}"]`);
  if (!button) return;
  e.preventDefault();
  button.click();
}

export function ApprovalsList() {
  const { snapshot, act, request, loading, refresh } = useWorkspace();
  const approvals = snapshot.approvals;
  const plans = snapshot.ceoPlans ?? [];
  const decide = (id: string, decision: 'allow' | 'deny') =>
    void act(() => request(`/approvals/${id}`, { decision }));
  const notes = noteGroups(snapshot.noteSuggestions);
  const mayEdit = useMayEditNotes();

  if (!approvals.length && !plans.length && !notes.length)
    return (
      <Empty
        icon={ShieldCheck}
        title="No pending approvals"
        description="Permission requests from your agents and plans of the CEO collect here."
      />
    );

  return (
    <div className="flex flex-col overflow-y-auto">
      <ul className="flex flex-col gap-3 p-3" onKeyDown={onCardKey}>
        {approvals.map((a) => (
          <li
            key={a.id}
            tabIndex={0}
            data-approval-card="true"
            aria-keyshortcuts="A R Shift+A ArrowUp ArrowDown"
            className="rounded-card border border-line bg-panel-2 p-3 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ApprovalBody approval={a} decide={decide} disabled={loading} />
          </li>
        ))}
        {plans.map((plan) => (
          <li key={plan.id}>
            <CeoPlanCard plan={plan} onChange={refresh} />
          </li>
        ))}
        {notes.map((group) => (
          <li
            key={group[0].runId ?? group[0].id}
            tabIndex={0}
            data-approval-card="true"
            className="rounded-card border border-line bg-panel-2 p-3 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <NoteCard notes={group} mayEdit={mayEdit} />
          </li>
        ))}
      </ul>
      {approvals.length > 0 && (
        <small className="px-3 pb-3 text-xs text-faint">
          Focus a card: A approve · R reject · Shift+A always allow · ↑ ↓ move
        </small>
      )}
    </div>
  );
}

/** One approval's card by kind; the Approvals tab and the chat thread both show it. */
export function ApprovalBody(card: Card) {
  const kind = card.approval.request.kind;
  if (kind === 'budget') return <BudgetCard {...card} />;
  if (kind === 'routine') return <RoutineCard {...card} />;
  if (kind === 'plan') return <PlanCard {...card} />;
  if (kind === 'workflow') return <WorkflowCard {...card} />;
  if (agentQuestions(card.approval.request)) return <QuestionCard {...card} />;
  return <PermissionCard {...card} />;
}

/** The figures are a snapshot from when dispatch blocked the run; Budget shows live ones. */
function BudgetCard({ approval: a, decide, disabled }: Card) {
  const r = a.request;
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Badge variant="stopped">budget</Badge>
        {r.title}
      </div>
      <p className="py-1 text-xs text-muted">
        When blocked: <span className="font-mono">{usd(Number(r.committedUsd))}</span> committed +{' '}
        <span className="font-mono">{usd(Number(r.capUsd))}</span> for this run &gt;{' '}
        <span className="font-mono">{usd(Number(r.limitUsd))}</span> ({budgetName(r)})
      </p>
      <RunLine runId={a.runId} />
      <div className="flex items-center justify-end gap-2">
        <Link href="/budget?tab=budgets" className="mr-auto text-xs text-accent">
          Raise the limit
        </Link>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-shortcut="r"
          onClick={() => decide(a.id, 'deny')}
        >
          Wait
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          data-shortcut="a"
          onClick={() => decide(a.id, 'allow')}
        >
          Allow this run
        </Button>
      </div>
    </>
  );
}

/** A confirmed routine's occurrence; unanswered, it expires when the next one comes due. */
function RoutineCard({ approval: a, decide, disabled }: Card) {
  const r = a.request;
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Badge>routine</Badge>
        {r.title}
      </div>
      <p className="py-1 text-xs text-muted">
        {r.byMessage
          ? `A message arrived ${formatDateTime(r.occurrence)}. Expires ${formatDateTime(r.expiresAt)}.`
          : r.expiresAt
            ? `Expires at the next occurrence, ${formatDateTime(r.expiresAt)}.`
            : 'Expires at the next occurrence.'}
      </p>
      <RunLine runId={a.runId} />
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-shortcut="r"
          onClick={() => decide(a.id, 'deny')}
        >
          Skip
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          data-shortcut="a"
          onClick={() => decide(a.id, 'allow')}
        >
          Run now
        </Button>
      </div>
    </>
  );
}
