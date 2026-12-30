'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { terminal } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { ApprovalBody } from '../shell/approvals-list';
import { CeoPlanCard } from '../shell/ceo-plan-card';
import type { CeoPlan } from '../shell/lib/ceo';
import { short, usd } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { duration, thinkLabel, type Turn as TurnRow } from './chat-model';
import { Markdown } from '../ui/markdown';

export type Live = { text: string; tool: string | null };
const FOLDED = 2;

function ToolChips({ tools }: { tools: string[] }) {
  const [open, setOpen] = useState(false);
  if (!tools.length) return null;
  const shown = open ? tools : tools.slice(0, FOLDED);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((t, i) => (
        <Badge key={i} variant="tool" className="font-mono normal-case">
          {t}
        </Badge>
      ))}
      {tools.length > FOLDED && (
        <button type="button" className="text-xs text-accent" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `+${tools.length - FOLDED} more`}
        </button>
      )}
    </div>
  );
}

/** The inline box for a turn that is not a plain reply: queued, working, stopped, interrupted. */
function TurnState({ turn, live, ahead }: { turn: TurnRow; live?: Live; ahead: number }) {
  const { status, reason } = turn;
  if (status === 'queued')
    return (
      <p role="status" className="text-sm text-muted">
        {reason === 'budget'
          ? 'Waiting on a budget. Allow it in Approvals or raise the limit on Budget.'
          : reason === 'runner_offline'
            ? 'Waiting for the host runner.'
            : `Waiting for a free slot. ${ahead} ${ahead === 1 ? 'run' : 'runs'} ahead.`}
      </p>
    );
  if (!terminal(status) && status !== 'waiting_approval')
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 size={14} className="animate-spin" />
        {live?.tool ? `Working · ${live.tool}` : 'Thinking…'}
      </p>
    );
  if (status === 'cancelled' && reason === 'budget')
    return <div className="alert error">Stopped by budget: the cap for this run was reached.</div>;
  if (status === 'interrupted')
    return (
      <div className="alert" role="alert">
        <span>
          The runner stopped during this reply. Nothing is replayed: inspect the worktree, then
          continue or retry from the run.
        </span>
        <Link href={`/runs/${turn.runId}`} className="text-sm text-accent">
          Inspect run
        </Link>
      </div>
    );
  if (status === 'failed' && turn.error) return <div className="alert error">{turn.error}</div>;
  if (status === 'cancelled') return <p className="text-sm text-muted">Stopped.</p>;
  return null;
}

/** One exchange: your message, then the agent's reply with its tools, state and footer. */
export function TurnView({
  turn,
  plan,
  onPlanChange,
  live,
  ahead,
}: {
  turn: TurnRow;
  /** What the CEO proposed in this turn. */
  plan?: CeoPlan;
  onPlanChange: () => Promise<void>;
  live?: Live;
  ahead: number;
}) {
  const { snapshot, act, request, loading } = useWorkspace();
  const approvals = snapshot.approvals.filter((a) => a.runId === turn.runId);
  const decide = (id: string, decision: 'allow' | 'deny') =>
    void act(() => request(`/approvals/${id}`, { decision }));
  const text = turn.reply ?? (terminal(turn.status) ? '' : live?.text);
  const took = duration(turn);
  const think = turn.effort
    ? turn.effort.charAt(0).toUpperCase() + turn.effort.slice(1)
    : 'Default';
  return (
    <li className="flex flex-col gap-2" aria-label={`Turn ${short(turn.runId)}`}>
      <div className="ml-auto flex max-w-[80%] flex-col items-end gap-1">
        <p className="whitespace-pre-wrap rounded-card bg-panel-2 px-3 py-2 text-sm">
          {turn.prompt}
        </p>
        <small className="font-mono text-2xs text-faint">
          {turn.model || 'default model'} · Think {think}
        </small>
      </div>
      <div className="flex max-w-[90%] flex-col gap-2">
        <ToolChips tools={turn.tools} />
        {text && <Markdown text={text} className="text-sm" />}
        {approvals.map((a) => (
          <div key={a.id} className="rounded-card border border-line bg-panel-2 p-3">
            <ApprovalBody approval={a} decide={decide} disabled={loading} />
          </div>
        ))}
        {plan && <CeoPlanCard plan={plan} onChange={onPlanChange} inChat />}
        <TurnState turn={turn} live={live} ahead={ahead} />
        <small className="flex flex-wrap gap-x-2 font-mono text-2xs text-faint">
          <span>{short(turn.runId)}</span>
          {took && <span>{took}</span>}
          {turn.costUsd !== null && <span>{usd(turn.costUsd)}</span>}
          {turn.model && <span>{turn.model}</span>}
          <span>{thinkLabel(turn.effort, turn.appliedEffort)}</span>
          <Link href={`/runs/${turn.runId}`} className="text-accent">
            open run
          </Link>
        </small>
      </div>
    </li>
  );
}
