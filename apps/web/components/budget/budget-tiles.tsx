'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  BUDGET_TIME_ZONE,
  type BudgetPolicy,
  type BudgetSummary,
  type Runtime,
  type UsageQuery,
  type UsageReport,
} from '@crewfloor/shared';
import { Button } from '../ui/button';
import { PanelHeading } from '../shell/common';
import { usd } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { runtimes } from '../agents/editor-runtime';
import { berlinMonthStart } from './budget-math';

/** GET /usage for runs created since 00:00 Berlin on the 1st. */
export function useMonthUsage(groupBy: UsageQuery['groupBy']) {
  const { request } = useWorkspace();
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const from = encodeURIComponent(berlinMonthStart(new Date()).toISOString());
    request(
      `/usage?groupBy=${groupBy}&from=${from}&tz=${encodeURIComponent(BUDGET_TIME_ZONE)}`,
    ).then(setReport, (e: Error) => setError(e.message));
  }, [request, groupBy]);
  return { report, error };
}

/** Recorded cost of runs created since 00:00 Berlin on the 1st. */
export function MonthTile({ workspaceMonth }: { workspaceMonth?: BudgetSummary }) {
  const { report, error } = useMonthUsage('agent');
  const sum = (key: 'costUsd' | 'estimatedCostUsd') =>
    report?.groups.reduce((total, g) => total + g[key], 0) ?? 0;
  return (
    <section className="panel" data-testid="month-tile">
      <PanelHeading title="This month" />
      <div className="flex flex-col gap-1 px-3 pb-3">
        {error && <p className="error-text">{error}</p>}
        {!report && !error && <p className="subtle">Loading usage…</p>}
        {report && (
          <>
            {/* The headline number (#189): large, proportional figures. */}
            <p className="text-sm text-muted">
              <span className="block text-3xl font-semibold text-text tabular-nums">
                {usd(sum('costUsd'))}
              </span>
              {workspaceMonth && (
                <span>
                  of <span className="tabular-nums">{usd(workspaceMonth.limitUsd)}</span> workspace
                  budget
                </span>
              )}
            </p>
            <p className="text-xs text-muted">
              Recorded cost since the 1st, 00:00 Berlin. Estimated (local sign-in):{' '}
              <span className="font-mono">{usd(sum('estimatedCostUsd'))}</span>
            </p>
            {report.unknownRuns > 0 && (
              <p className="text-xs text-status-waiting">
                {report.unknownRuns} runs with unknown usage
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const share = (cost: number, groups: { costUsd: number }[]) => {
  const top = Math.max(...groups.map((g) => g.costUsd));
  return top > 0 ? Math.max(2, (cost / top) * 100) : 0;
};

/** This month's recorded cost per runtime the run started on (runs.provider). */
export function RuntimeTile() {
  const { report, error } = useMonthUsage('runtime');
  return (
    <section className="panel" data-testid="runtime-tile">
      <PanelHeading title="By runtime" />
      <div className="flex flex-col gap-1 px-3 pb-3">
        {error && <p className="error-text">{error}</p>}
        {!report && !error && <p className="subtle">Loading usage…</p>}
        {report && !report.groups.length && <p className="subtle">No usage this month.</p>}
        {!!report?.groups.length && (
          <ul className="flex flex-col gap-2">
            {report.groups.map((g) => (
              <li key={g.key ?? g.label} className="flex flex-col gap-1 text-sm">
                <span className="flex justify-between">
                  {/* Runs may carry providers no agent runtime has (e.g. cursor); show the raw id. */}
                  <span>{runtimes[g.label as Runtime]?.label ?? g.label}</span>
                  <span className="tabular-nums">{usd(g.costUsd)}</span>
                </span>
                {/* Share of this month's largest runtime (#189). */}
                <span aria-hidden className="h-1.5 rounded-pill bg-panel-2">
                  <span
                    className="block h-full rounded-pill bg-accent"
                    style={{ width: `${share(g.costUsd, report.groups)}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The fixed warn/stop rule and the editable default per-run cap. */
export function PolicyTile() {
  const { request, act } = useWorkspace();
  const [policy, setPolicy] = useState<BudgetPolicy | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request('/budgets/policy').then(
        (p: BudgetPolicy) => {
          setPolicy(p);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load]);
  return (
    <section className="panel">
      <PanelHeading title="Policy" />
      <div className="flex flex-col gap-2 px-3 pb-3">
        <p className="text-sm">
          Warn at each budget&apos;s threshold (default 80 %), stop at 100 % and ask in Approvals.
        </p>
        {error && <p className="error-text">{error}</p>}
        {policy && (
          <form
            className="field"
            onSubmit={(e) => {
              e.preventDefault();
              const defaultRunCapUsd = Number(new FormData(e.currentTarget).get('cap'));
              void act(async () => {
                await request('/budgets/policy', { defaultRunCapUsd }, 'PUT');
                await load();
              }, 'Per-run cap saved');
            }}
          >
            <label htmlFor="default-run-cap">Default per-run cap (USD)</label>
            <div className="inline-form">
              <input
                id="default-run-cap"
                name="cap"
                type="number"
                required
                min="0.01"
                step="0.01"
                // Remount on a new value so a reload shows what was saved.
                key={policy.defaultRunCapUsd}
                defaultValue={policy.defaultRunCapUsd}
              />
              <Button variant="outline" size="sm">
                Save cap
              </Button>
            </div>
            <small>Runs whose agent sets no per-run cap reserve this much.</small>
          </form>
        )}
      </div>
    </section>
  );
}
