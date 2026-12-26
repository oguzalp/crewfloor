'use client';
import { useState } from 'react';
import { ChartNoAxesColumn } from 'lucide-react';
import type {
  BudgetSummary,
  Runtime,
  UsageBucket,
  UsageSeriesGroup,
  UsageSeriesReport,
} from '@crewfloor/shared';
import { runtimes } from '../agents/runtimes';
import { StackedColumns } from '../charts';
import {
  bucketLabel,
  bucketTitle,
  chartSeries,
  compactNumber,
  usdTick,
} from '../charts/chart-data';
import { Figure, dimmed, figureGrid } from '../charts/chart-parts';
import { Empty } from '../shell/common';
import { usd } from '../shell/lib/format';
import { Segmented } from '../ui/segmented';
import { AgentUsageTable } from './agent-usage-table';
import { TokenSplit } from './token-split';
import { change, periodNames, usageNotes } from './usage-format';
import { useUsageSeries } from './use-usage-series';

const measures = [
  { value: 'cost', label: 'Cost' },
  { value: 'tokens', label: 'Tokens' },
] as const;
const groupings = [
  { value: 'agent', label: 'Agent' },
  { value: 'model', label: 'Model' },
  { value: 'runtime', label: 'Runtime' },
] as const;

/** Spend and tokens over time, and which agent used them. */
export function UsageTab({
  bucket,
  budgets,
}: {
  bucket: UsageBucket;
  budgets: BudgetSummary[] | null;
}) {
  const [measure, setMeasure] = useState<'cost' | 'tokens'>('cost');
  const [by, setBy] = useState<UsageSeriesReport['by']>('agent');
  const agents = useUsageSeries('agent', bucket);
  const other = useUsageSeries(by === 'agent' ? null : by, bucket);
  const chart = by === 'agent' || !other.report ? agents : other;
  const error = agents.error || other.error;
  const { report } = agents;
  if (!report)
    return error ? <p className="error-text">{error}</p> : <p className="subtle">Loading usage…</p>;
  return (
    <div className={dimmed(agents.loading || other.loading)}>
      {error && <p className="error-text">{error}</p>}
      <UsageFigures report={report} />
      <section className="panel px-4 py-3">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2>
            {measure === 'cost' ? 'Cost' : 'Tokens'} by {chart.report!.by}
          </h2>
          <div className="flex flex-wrap gap-3 sm:ml-auto">
            <Segmented label="Measure" options={measures} value={measure} onChange={setMeasure} />
            <Segmented label="Group by" options={groupings} value={by} onChange={setBy} />
          </div>
        </div>
        {report.total.runs ? (
          <UsageChart report={chart.report!} slots={chart.slots} measure={measure} />
        ) : (
          <Empty
            icon={ChartNoAxesColumn}
            title="No usage yet"
            description="Cost and tokens show here after a run reports its usage."
          />
        )}
      </section>
      <AgentUsageTable report={report} budgets={budgets} />
      <TokenSplit total={report.total} />
      {usageNotes(report).map((note) => (
        <p key={note} className="text-xs text-muted">
          {note}
        </p>
      ))}
    </div>
  );
}

function UsageFigures({ report: r }: { report: UsageSeriesReport }) {
  const perRun = (cost: number, runs: number) => (runs ? cost / runs : null);
  const now = perRun(r.total.costUsd, r.total.runs);
  return (
    <div className={figureGrid}>
      <Figure
        label={`Spend, ${periodNames[r.bucket].current}`}
        value={usd(r.total.costUsd)}
        note={change(r.total.costUsd, r.previous.costUsd, r.bucket)}
        trend={r.total.costSeries}
      />
      <Figure
        label="Tokens"
        value={compactNumber(r.total.tokens)}
        note={change(r.total.tokens, r.previous.tokens, r.bucket)}
        trend={r.total.tokenSeries}
      />
      <Figure
        label="Runs"
        value={r.total.runs.toLocaleString('en')}
        note={change(r.total.runs, r.previous.runs, r.bucket)}
        trend={r.total.runSeries}
      />
      <Figure
        label="Cost per run"
        value={now === null ? 'no data' : usd(now)}
        note={change(now, perRun(r.previous.costUsd, r.previous.runs), r.bucket)}
        trend={r.total.costSeries.map((c, i) => perRun(c, r.total.runSeries[i]) ?? 0)}
      />
    </div>
  );
}

function UsageChart({
  report: r,
  slots,
  measure,
}: {
  report: UsageSeriesReport;
  slots: Record<string, number>;
  measure: 'cost' | 'tokens';
}) {
  const cost = measure === 'cost';
  // Runs may carry providers no agent runtime has (e.g. cursor); show the raw id.
  const name = (g: UsageSeriesGroup) =>
    r.by === 'runtime' ? (runtimes[g.label as Runtime]?.label ?? g.label) : g.label;
  const total = cost ? usd(r.total.costUsd) : `${compactNumber(r.total.tokens)} tokens`;
  return (
    <StackedColumns
      summary={`${cost ? 'Cost' : 'Tokens'} by ${r.by}, ${periodNames[r.bucket].current}: ${total} in total`}
      columns={r.buckets.map((b) => ({
        label: bucketLabel(b, r.bucket),
        title: bucketTitle(b, r.bucket),
      }))}
      series={chartSeries(r.groups, cost ? 'costSeries' : 'tokenSeries', slots, name)}
      format={cost ? usd : compactNumber}
      tick={cost ? usdTick : compactNumber}
    />
  );
}
