'use client';
import type { BudgetSummary } from '@crewfloor/shared';
import { RunningTotal } from '../charts';
import { dimmed } from '../charts/chart-parts';
import { usd } from '../shell/lib/format';
import { useUsageSeries } from '../usage/use-usage-series';
import { monthTotals } from './budget-math';

// Always covers this month and the whole month before.
const DAYS = 62;
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en', { month: 'long', timeZone: 'UTC' });

/** Recorded cost of this month adding up, against last month and the workspace's limit. */
export function MonthSpend({ workspaceMonth }: { workspaceMonth?: BudgetSummary }) {
  const { report, error, loading } = useUsageSeries('runtime', 'day', DAYS);
  if (!report)
    return error ? <p className="error-text">{error}</p> : <p className="subtle">Loading usage…</p>;
  const m = monthTotals(report.buckets, report.total.costSeries);
  const today = m.current.length;
  const spent = m.current[today - 1];
  // On the 31st a shorter month before has already ended.
  const before = m.previous[Math.min(today, m.previous.length) - 1];
  const limitUsd = workspaceMonth?.limitUsd;
  const context = [
    limitUsd !== undefined && `of ${usd(limitUsd)} workspace budget`,
    `${usd(before)} at this point last month`,
  ].filter(Boolean);
  return (
    <section className="panel flex flex-col gap-2 px-4 py-3" data-testid="month-spend">
      <h2>Spend this month</h2>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold">{usd(spent)}</span>
        <span className="text-sm text-muted">{context.join(' · ')}</span>
      </p>
      <div className={dimmed(loading)}>
        <RunningTotal
          summary={`Spend adding up in ${monthName(m.month)}: ${usd(spent)} so far, ${context.join(', ')}`}
          current={{ label: monthName(m.month), values: m.current }}
          previous={{ label: monthName(m.previousMonth), values: m.previous }}
          limitUsd={limitUsd}
        />
      </div>
      {error && <p className="error-text">{error}</p>}
    </section>
  );
}
