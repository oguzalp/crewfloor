'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  METRIC_RUN_IDS,
  type AgentMetricsDay,
  type AgentMetricsReport,
  type Metric,
  type UsageBucket,
} from '@crewfloor/shared';
import { short } from '../shell/lib/format';
import { useRunChanges } from '../shell/use-run-changes';
import { useWorkspace } from '../shell/workspace';
import { formatMetric, type MetricKind } from './metrics-format';

/** GET /metrics/agents for the last 30 days, or for a chart's last `count` buckets; refetched when a run ends. */
export function useAgentMetrics(bucket?: UsageBucket, count?: number) {
  const { request } = useWorkspace();
  const [report, setReport] = useState<AgentMetricsReport | null>(null);
  const [error, setError] = useState('');
  const changes = useRunChanges();
  useEffect(() => {
    // A slower answer for an earlier period must not overwrite the current one.
    let stale = false;
    const query = bucket ? `?bucket=${bucket}${count ? `&count=${count}` : ''}` : '';
    request(`/metrics/agents${query}`).then(
      (r: AgentMetricsReport) => {
        if (stale) return;
        setReport(r);
        setError('');
      },
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [request, bucket, count, changes]);
  return { report, error };
}

/** A metric that opens the list of runs it came from; "no data" for null. */
export function MetricValue({
  metric,
  kind,
  label,
}: {
  metric: Metric;
  kind: MetricKind;
  label: string;
}) {
  const text = formatMetric(metric.value, kind);
  if (metric.value === null) return <span className="text-muted">{text}</span>;
  return (
    <details>
      <summary
        className="cursor-pointer font-mono whitespace-nowrap"
        aria-label={`${label}: ${text}. Show runs`}
      >
        {text}
      </summary>
      {metric.runIds.length ? (
        <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto py-1 text-xs">
          {metric.runIds.map((id) => (
            <li key={id}>
              <Link href={`/runs/${id}`} className="font-mono text-accent">
                Run {short(id)}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">No runs behind this number.</p>
      )}
      {metric.runIds.length >= METRIC_RUN_IDS && (
        <p className="text-xs text-muted">
          Newest {METRIC_RUN_IDS} runs shown; the list stops there.
        </p>
      )}
    </details>
  );
}

/** Runs per day as bars: finished runs teal, failed and interrupted red on top. */
export function Sparkline({ days }: { days: AgentMetricsDay[] }) {
  const total = (d: AgentMetricsDay) => d.completed + d.failed + d.interrupted;
  const max = Math.max(1, ...days.map(total));
  const runs = days.reduce((sum, d) => sum + total(d), 0);
  const active = days.filter((d) => total(d) > 0).length;
  const height = 32;
  const bar = (n: number) => (n / max) * height;
  return (
    <svg
      role="img"
      aria-label={`Runs per day: ${runs} runs on ${active} of ${days.length} days`}
      viewBox={`0 0 ${days.length * 4} ${height}`}
      preserveAspectRatio="none"
      className="h-8 w-full"
    >
      {days.map((d, i) => (
        <g key={d.day}>
          <title>{`${d.day}: ${total(d)} runs`}</title>
          <rect
            x={i * 4}
            y={height - bar(d.completed)}
            width={3}
            height={bar(d.completed)}
            className="fill-accent"
          />
          <rect
            x={i * 4}
            y={height - bar(total(d))}
            width={3}
            height={bar(d.failed + d.interrupted)}
            className="fill-status-stopped"
          />
        </g>
      ))}
    </svg>
  );
}
