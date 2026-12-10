'use client';
import { fillDays, metricColumns } from './metrics-format';
import { MetricValue, Sparkline, useAgentMetrics } from './metric-value';

const panelKeys = ['successRate', 'reviewPassRate', 'mergedTasks', 'costPerMergedTaskUsd'];
const panelColumns = metricColumns.filter((c) => panelKeys.includes(c.key));

/** DESIGN#agent-panel: runs per day and four quality numbers for the last 30 days. */
export function AgentQuality({ agentId }: { agentId: string }) {
  const { report, error } = useAgentMetrics(30);
  if (error) return <p className="error-text">{error}</p>;
  if (!report) return <p className="subtle">Loading metrics…</p>;
  const agent = report.agents.find((a) => a.agentId === agentId);
  if (!agent) return <p className="subtle">no data</p>;
  return (
    <>
      <Sparkline days={fillDays(agent.daily, report.from, report.to, report.timeZone)} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {panelColumns.map((c) => (
          <div key={c.key} className="contents">
            <dt className="text-muted">{c.label}</dt>
            <dd className="min-w-0">
              <MetricValue metric={agent[c.key]} kind={c.kind} label={c.label} />
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
