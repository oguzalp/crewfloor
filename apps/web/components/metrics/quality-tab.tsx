'use client';
import { ChartNoAxesColumn } from 'lucide-react';
import type { TeamMetrics, UsageBucket } from '@crewfloor/shared';
import { StackedColumns } from '../charts';
import { bucketLabel, bucketTitle } from '../charts/chart-data';
import { Figure, dimmed, figureGrid } from '../charts/chart-parts';
import { Empty } from '../shell/common';
import { periodNames } from '../usage/usage-format';
import { useAgentMetrics } from './metric-value';
import { formatMetric } from './metrics-format';
import { QualityTable } from './quality-table';

/** This day, week or month in numbers per team and agent, and how runs ended over time. */
export function QualityTab({ bucket }: { bucket: UsageBucket }) {
  const now = useAgentMetrics(bucket, 1);
  const history = useAgentMetrics(bucket);
  const error = now.error || history.error;
  const team = now.report?.team;
  const past = history.report?.team;
  if (!now.report || !team || !past)
    return error ? (
      <p className="error-text">{error}</p>
    ) : (
      <p className="subtle">Loading metrics…</p>
    );
  return (
    <div className={dimmed((team.bucket !== bucket || past.bucket !== bucket) && !error)}>
      {error && <p className="error-text">{error}</p>}
      <TeamFigures team={team} />
      <RunResults team={past} />
      <QualityTable agents={now.report.agents} period={periodNames[team.bucket].current} />
    </div>
  );
}

const count = (team: TeamMetrics, key: keyof TeamMetrics['series'][number]) =>
  team.series.reduce((sum, s) => sum + s[key], 0);

function TeamFigures({ team }: { team: TeamMetrics }) {
  const failed = count(team, 'failed');
  const runs = count(team, 'completed') + failed + count(team, 'interrupted');
  const { successRate: now, previousSuccessRate: before } = team;
  const { current, previous } = periodNames[team.bucket];
  const points = now !== null && before !== null ? Math.round((now - before) * 100) : null;
  const arrow = !points ? '' : points > 0 ? '↑ ' : '↓ ';
  const reverted = team.revertedMerges;
  return (
    <div className={figureGrid}>
      <Figure
        label={`Success rate, ${current}`}
        value={formatMetric(now, 'percent')}
        note={
          points === null
            ? `No data by ${previous}`
            : `${arrow}${Math.abs(points)} points vs ${previous}`
        }
      />
      <Figure
        label="Failed runs"
        value={String(failed)}
        note={`of ${runs.toLocaleString('en')} ended runs`}
      />
      <Figure
        label="Merged tasks"
        value={String(team.mergedTasks)}
        note={reverted === null ? 'not yet checked for reverts' : `${reverted} reverted`}
      />
      <Figure
        label="Median time to done"
        value={formatMetric(team.medianTimeToDoneSeconds, 'duration')}
        note="from a task's first run to the end of its workflow"
      />
    </div>
  );
}

const results = [
  { id: 'completed', label: 'Completed', color: 'var(--status-working)' },
  { id: 'failed', label: 'Failed', color: 'var(--status-stopped)' },
  { id: 'interrupted', label: 'Interrupted', color: 'var(--chart-other)' },
] as const;

function RunResults({ team }: { team: TeamMetrics }) {
  const totals = results.map((r) => `${count(team, r.id)} ${r.label.toLowerCase()}`);
  const any = results.some((r) => count(team, r.id) > 0);
  return (
    <section className="panel flex flex-col gap-3 px-4 py-3">
      <h2>Runs by result, {periodNames[team.bucket].range}</h2>
      {any ? (
        <StackedColumns
          summary={`Runs by result, ${periodNames[team.bucket].range}: ${totals.join(', ')}`}
          columns={team.buckets.map((b) => ({
            label: bucketLabel(b, team.bucket),
            title: bucketTitle(b, team.bucket),
          }))}
          series={results.map((r) => ({ ...r, values: team.series.map((s) => s[r.id]) }))}
          format={String}
          tick={String}
          wholeNumbers
        />
      ) : (
        <Empty
          icon={ChartNoAxesColumn}
          title="No finished runs"
          description="Results show here after an agent's first run ends."
        />
      )}
    </section>
  );
}
