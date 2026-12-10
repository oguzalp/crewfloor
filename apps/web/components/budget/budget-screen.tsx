'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Wallet } from 'lucide-react';
import { BUDGET_TIME_ZONE, type BudgetSummary } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { MetricsTable } from '../metrics/metrics-table';
import { Empty, PanelHeading } from '../shell/common';
import { usd } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { BudgetDialog } from './budget-dialog';
import { budgetBar } from './budget-math';
import { MonthTile, PolicyTile, RuntimeTile } from './budget-tiles';
import { AgentTile } from './agent-tile';

// The server's state decides the colour, so the bar never disagrees with dispatch.
const stateColour = {
  ok: 'bg-status-working',
  warn: 'bg-status-waiting',
  blocked: 'bg-status-stopped',
} as const;

/** Tiles, then one row per budget in API order; held and spent refresh on the 5 s tick. */
export function BudgetScreen() {
  const { request, act, now } = useWorkspace();
  const [budgets, setBudgets] = useState<BudgetSummary[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<BudgetSummary | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(
    () =>
      request('/budgets').then(
        (rows: BudgetSummary[]) => {
          setBudgets(rows);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load, now]);
  const edit = (budget: BudgetSummary | null) => {
    setEditing(budget);
    setOpen(true);
  };
  const remove = (b: BudgetSummary) => {
    if (confirm(`Delete the ${b.period} budget for ${b.label}?`))
      void act(async () => {
        await request(`/budgets/${b.id}`, undefined, 'DELETE');
        await load();
      }, 'Budget deleted');
  };
  const addButton = (
    <Button size="sm" onClick={() => edit(null)}>
      <Plus size={14} /> Add budget
    </Button>
  );
  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium">Budget</h1>
        <Link href="/settings/prices" className="text-sm text-accent">
          Price book
        </Link>
      </div>
      <Tabs defaultValue="budgets">
        <TabsList>
          <TabsTrigger value="budgets">Budgets</TabsTrigger>
          <TabsTrigger value="metrics">Metrics</TabsTrigger>
        </TabsList>
        <TabsContent value="budgets" className="tabs-content flex flex-col gap-4">
          {/* As many tiles per row as fit at 240px or more: the side panel takes room (#189). */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
            <MonthTile
              workspaceMonth={budgets?.find((b) => b.scope === 'workspace' && b.period === 'month')}
            />
            <RuntimeTile />
            <AgentTile />
            <PolicyTile />
          </div>
          <section className="panel">
            <PanelHeading title="Budgets" count={budgets?.length} right={addButton} />
            {error && <p className="error-text px-3">{error}</p>}
            {!budgets && !error && <p className="subtle px-3">Loading budgets…</p>}
            {budgets && !budgets.length && (
              <Empty
                icon={Wallet}
                title="No budgets"
                description="Set a limit per agent, department, project or the whole workspace."
                action={addButton}
              />
            )}
            {!!budgets?.length && (
              <ul>
                {budgets.map((b) => (
                  <BudgetRow
                    key={b.id}
                    budget={b}
                    onEdit={() => edit(b)}
                    onDelete={() => remove(b)}
                  />
                ))}
              </ul>
            )}
            <div className="panel-footer">
              Runs on a local sign-in count at estimated cost; your subscription is what you pay. An
              agent&apos;s monthly budget is the same row as in the agent editor.
            </div>
          </section>
        </TabsContent>
        <TabsContent value="metrics">
          <MetricsTable />
        </TabsContent>
      </Tabs>
      <BudgetDialog open={open} budget={editing} onClose={() => setOpen(false)} onSaved={load} />
    </div>
  );
}

function BudgetRow({
  budget: b,
  onEdit,
  onDelete,
}: {
  budget: BudgetSummary;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const bar = budgetBar(b);
  const colour = stateColour[b.state];
  // periodEnd is midnight in Berlin, so the Berlin calendar date is the reset day.
  const resets = new Date(b.periodEnd).toLocaleDateString(undefined, {
    timeZone: BUDGET_TIME_ZONE,
  });
  return (
    <li data-testid="budget-row" className="flex flex-col gap-2 border-t border-line px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{b.label}</span>
        <Badge>{b.scope}</Badge>
        <span className="text-xs text-faint">
          {b.period} · resets {resets}
        </span>
        <div className="project-actions ml-auto">
          <button className="text-button" onClick={onEdit}>
            Edit
          </button>
          <button className="text-button" onClick={onDelete}>
            Delete
          </button>
        </div>
      </div>
      <div
        role="meter"
        aria-label={`${b.label} budget used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(bar.spentPct + bar.heldPct)}
        data-state={b.state}
        className="relative h-2 overflow-hidden rounded-pill bg-panel-2"
      >
        <div
          className={`absolute inset-y-0 left-0 ${colour}`}
          style={{ width: `${bar.spentPct}%` }}
        />
        <div
          className={`absolute inset-y-0 opacity-40 ${colour}`}
          style={{ left: `${bar.spentPct}%`, width: `${bar.heldPct}%` }}
        />
        <div
          className="absolute inset-y-0 w-0.5 bg-text"
          style={{ left: `${bar.markerPct}%` }}
          title={`Warn at ${b.warnPct} %`}
        />
      </div>
      <p className="font-mono text-xs">
        {usd(b.spentUsd)} spent · {usd(b.heldUsd)} held / {usd(b.limitUsd)}
      </p>
      {b.unknownRuns > 0 && (
        <p className="text-xs text-status-waiting">{b.unknownRuns} runs with unknown usage</p>
      )}
    </li>
  );
}
