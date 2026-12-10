'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Badge } from '../ui/badge';
import { EmptyState } from '../ui/empty-state';
import { StatusBadge } from '../shell/common';
import { usd } from '../shell/lib/format';
import { budgetBar } from '../budget/budget-math';
import { budgetState } from './agent-panel-data';

type Row = Record<string, any>;

const stateColour = {
  ok: 'bg-status-working',
  warn: 'bg-status-waiting',
  blocked: 'bg-status-stopped',
} as const;

export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h4 className="text-xs font-medium text-muted uppercase">{title}</h4>
      {children}
    </section>
  );
}

export function KeyValues({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="min-w-0 truncate">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "spent / limit", percent and a bar coloured by the agent's warn threshold. */
export function MonthlyBudget({ agent, spentUsd }: { agent: Row; spentUsd: number | null }) {
  if (agent.budgetMonthlyUsd == null)
    return <p className="text-sm text-muted">No monthly limit. Set one in Edit › Budget.</p>;
  if (spentUsd === null) return <p className="subtle">Loading usage…</p>;
  const limitUsd = Number(agent.budgetMonthlyUsd);
  const warnPct = agent.budgetWarnPct;
  const bar = budgetBar({ spentUsd, heldUsd: 0, limitUsd, warnPct });
  const percent = limitUsd > 0 ? Math.round((spentUsd / limitUsd) * 100) : 100;
  return (
    <div className="flex flex-col gap-1">
      <p className="flex justify-between text-sm">
        <span className="font-mono">
          {usd(spentUsd)} / {usd(limitUsd)}
        </span>
        <span className="font-mono text-muted">{percent} %</span>
      </p>
      <div
        role="meter"
        aria-label={`${agent.name} monthly budget used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(bar.spentPct)}
        className="relative h-2 overflow-hidden rounded-pill bg-panel-2"
      >
        <div
          className={`absolute inset-y-0 left-0 ${stateColour[budgetState(spentUsd, limitUsd, warnPct)]}`}
          style={{ width: `${bar.spentPct}%` }}
        />
      </div>
      <p className="text-xs text-faint">
        Warn at {warnPct} %, stop at 100 % and send to approvals.
      </p>
    </div>
  );
}

export function RecentRuns({ runs }: { runs: Row[] }) {
  if (!runs.length) return <EmptyState icon={Play} title="No runs yet." className="py-6" />;
  return (
    <ul className="flex flex-col gap-1">
      {runs.map((run) => (
        <li key={run.id}>
          <Link
            href={`/runs/${run.id}`}
            className="flex items-center justify-between gap-2 rounded-md px-1 py-0.5 text-sm hover:bg-panel-2"
          >
            <span className="min-w-0 truncate">{run.prompt}</span>
            <StatusBadge status={run.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Chips({ items, variant }: { items: string[]; variant?: 'tool' }) {
  if (!items.length) return <p className="text-sm text-muted">None</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((item) => (
        <Badge key={item} variant={variant}>
          {item}
        </Badge>
      ))}
    </div>
  );
}

export function Subagents({ subagents }: { subagents: Row[] }) {
  if (!subagents.length) return <p className="text-sm text-muted">None</p>;
  return (
    <ul className="flex flex-col gap-1">
      {subagents.map((sub) => (
        <li
          key={sub.slug}
          className="rounded-md border border-dashed border-line px-2 py-1 font-mono text-xs"
        >
          {sub.slug} · {sub.model || 'inherits model'}
        </li>
      ))}
    </ul>
  );
}
