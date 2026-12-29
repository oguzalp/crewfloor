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

/** This day, week or month in numbers, and spend and tokens over the ones before. */
export function UsageTab({
  bucket,
  budgets,
}: {
  bucket: UsageBucket;
  budgets: BudgetSummary[] | null;
}) {
  const [measure, setMeasure] = useState<'cost' | 'tokens'>('cost');
  const [by, setBy] = useState<UsageSeriesReport['by']>('agent');
  const now = useUsageSeries('agent', bucket, 1);
  const agents = useUsageSeries('agent', bucket);
  const other = useUsageSeries(by === 'agent' ? null : by, bucket);
  const chart = by === 'agent' || !other.report ? agents : other;
  const error = now.error || agents.error || other.error;
  const { report } = agents;
  if (!report || !now.report)
    return error ? <p className="error-text">{error}</p> : <p className="subtle">Loading usage…</p>;
  const { range } = periodNames[report.bucket];
  const { current } = periodNames[now.report.bucket];
  return (
    <div className={dimmed(now.loading || agents.loading || other.loading)}>
      {error && <p className="error-text">{error}</p>}
      <UsageFigures report={now.report} history={report} />
      <section className="panel px-4 py-3">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div>
            <h2>
              {measure === 'cost' ? 'Cost' : 'Tokens'} by {chart.report!.by}
            </h2>
            <p className="text-xs text-muted">
              {sentence(range)}: {measured(report, measure)}
            </p>
          </div>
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
        {usageNotes(report).map((note) => (
          <p key={note} className="mt-2 text-xs text-muted">
            {sentence(range)}: {note}
          </p>
        ))}
      </section>
      <AgentUsageTable report={now.report} budgets={budgets} period={current} />
      <TokenSplit total={now.report.total} period={current} />
    </div>
  );
}

const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
const measured = ({ total }: UsageSeriesReport, measure: 'cost' | 'tokens') =>
  measure === 'cost' ? usd(total.costUsd) : `${compactNumber(total.tokens)} tokens`;

/** The running period's numbers; the trend lines show the chart's whole range. */
function UsageFigures({
  report: r,
  history,
}: {
  report: UsageSeriesReport;
  history: UsageSeriesReport;
}) {
  const { costSeries, tokenSeries, runSeries } = history.total;
  const perRun = (cost: number, runs: number) => (runs ? cost / runs : null);
  const now = perRun(r.total.costUsd, r.total.runs);
  return (
    <div className={figureGrid}>
      <Figure
        label={`Spend, ${periodNames[r.bucket].current}`}
        value={usd(r.total.costUsd)}
        note={change(r.total.costUsd, r.previous.costUsd, r.bucket)}
        trend={costSeries}
      />
      <Figure
        label="Tokens"
        value={compactNumber(r.total.tokens)}
        note={change(r.total.tokens, r.previous.tokens, r.bucket)}
        trend={tokenSeries}
      />
      <Figure
        label="Runs"
        value={r.total.runs.toLocaleString('en')}
        note={change(r.total.runs, r.previous.runs, r.bucket)}
        trend={runSeries}
      />
      <Figure
        label="Cost per run"
        value={now === null ? 'no data' : usd(now)}
        note={change(now, perRun(r.previous.costUsd, r.previous.runs), r.bucket)}
        trend={costSeries.map((c, i) => perRun(c, runSeries[i]) ?? 0)}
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
  return (
    <StackedColumns
      summary={`${cost ? 'Cost' : 'Tokens'} by ${r.by}, ${periodNames[r.bucket].range}: ${measured(r, measure)} in total`}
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
