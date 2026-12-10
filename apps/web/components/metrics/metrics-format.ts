import type { AgentMetrics, AgentMetricsDay } from '@crewfloor/shared';
import { usd } from '../shell/lib/format';

export type MetricKey = Exclude<keyof AgentMetrics, 'agentId' | 'name' | 'daily'>;
export type MetricKind = 'count' | 'percent' | 'usd' | 'duration';
export type SortKey = MetricKey | 'name';
export type SortDirection = 'ascending' | 'descending';

export const metricColumns: { key: MetricKey; label: string; kind: MetricKind }[] = [
  { key: 'successRate', label: 'Success rate', kind: 'percent' },
  { key: 'reviewPassRate', label: 'Review pass rate', kind: 'percent' },
  { key: 'qaReturns', label: 'QA returns', kind: 'count' },
  { key: 'mergedTasks', label: 'Merged tasks', kind: 'count' },
  { key: 'costPerMergedTaskUsd', label: 'Cost per merged task', kind: 'usd' },
  { key: 'revertedMerges', label: 'Reverted merges', kind: 'count' },
  { key: 'medianTimeToDoneSeconds', label: 'Median time to done', kind: 'duration' },
  { key: 'completed', label: 'Completed', kind: 'count' },
  { key: 'failed', label: 'Failed', kind: 'count' },
  { key: 'interrupted', label: 'Interrupted', kind: 'count' },
];

export function formatDuration(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} h`;
  return `${(seconds / 86400).toFixed(1)} d`;
}

/** null is "no data", never 0; a real 0 prints as 0. */
export function formatMetric(value: number | null, kind: MetricKind) {
  if (value === null) return 'no data';
  if (kind === 'percent') return `${Math.round(value * 100)} %`;
  if (kind === 'usd') return usd(value);
  if (kind === 'duration') return formatDuration(value);
  return String(value);
}

/** Agents with no data for the column go last in both directions. */
export function sortAgents(agents: AgentMetrics[], key: SortKey, direction: SortDirection) {
  const sign = direction === 'ascending' ? 1 : -1;
  return [...agents].sort((a, b) => {
    if (key === 'name') return sign * a.name.localeCompare(b.name);
    const x = a[key].value;
    const y = b[key].value;
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (x - y);
  });
}

const dayIn = (instant: Date, timeZone: string) =>
  instant.toLocaleDateString('en-CA', { timeZone });

/** One entry per calendar day of [from, to) in the report's time zone; missing days had no runs. */
export function fillDays(daily: AgentMetricsDay[], from: string, to: string, timeZone: string) {
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const last = dayIn(new Date(new Date(to).getTime() - 1), timeZone);
  const days: AgentMetricsDay[] = [];
  // Calendar arithmetic in UTC so DST changes never skip or repeat a day.
  for (
    const cursor = new Date(`${dayIn(new Date(from), timeZone)}T00:00:00Z`);
    cursor.toISOString().slice(0, 10) <= last;
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    const day = cursor.toISOString().slice(0, 10);
    days.push(byDay.get(day) ?? { day, completed: 0, failed: 0, interrupted: 0 });
  }
  return days;
}
