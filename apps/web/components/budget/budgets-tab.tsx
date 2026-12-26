'use client';
import { useState } from 'react';
import { Plus, Wallet } from 'lucide-react';
import type { BudgetSummary } from '@crewfloor/shared';
import { Empty, PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { BudgetDialog } from './budget-dialog';
import { byUse } from './budget-math';
import { BudgetRow } from './budget-row';
import { MonthSpend } from './month-spend';
import { PerRunCap } from './per-run-cap';

/** This month's spend, then one line per budget, closest to its limit first. */
export function BudgetsTab({
  budgets,
  error,
  reload,
}: {
  budgets: BudgetSummary[] | null;
  error: string;
  reload: () => Promise<unknown>;
}) {
  const { request, act } = useWorkspace();
  const [editing, setEditing] = useState<BudgetSummary | null>(null);
  const [open, setOpen] = useState(false);
  const edit = (budget: BudgetSummary | null) => {
    setEditing(budget);
    setOpen(true);
  };
  const remove = (b: BudgetSummary) => {
    if (confirm(`Delete the ${b.period} budget for ${b.label}?`))
      void act(async () => {
        await request(`/budgets/${b.id}`, undefined, 'DELETE');
        await reload();
      }, 'Budget deleted');
  };
  const addButton = (
    <Button size="sm" onClick={() => edit(null)}>
      <Plus size={14} /> Add budget
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      <MonthSpend
        workspaceMonth={budgets?.find((b) => b.scope === 'workspace' && b.period === 'month')}
      />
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
            {[...budgets].sort(byUse).map((b) => (
              <BudgetRow key={b.id} budget={b} onEdit={() => edit(b)} onDelete={() => remove(b)} />
            ))}
          </ul>
        )}
        <div className="panel-footer">
          Runs on a local sign-in count at estimated cost; your subscription is what you pay. An
          agent&apos;s monthly budget is the same as in the agent editor.
        </div>
      </section>
      <PerRunCap />
      <BudgetDialog open={open} budget={editing} onClose={() => setOpen(false)} onSaved={reload} />
    </div>
  );
}
