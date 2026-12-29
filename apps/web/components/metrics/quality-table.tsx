'use client';
import { useState } from 'react';
import type { AgentMetrics } from '@crewfloor/shared';
import {
  metricColumns,
  sortAgents,
  type MetricKey,
  type SortDirection,
  type SortKey,
} from './metrics-format';
import { MetricValue } from './metric-value';

const shown: MetricKey[] = [
  'successRate',
  'failed',
  'reviewPassRate',
  'mergedTasks',
  'costPerMergedTaskUsd',
  'medianTimeToDoneSeconds',
];
const columns = shown.map((key) => metricColumns.find((c) => c.key === key)!);
// Opened per agent, so the table stays readable.
const more = metricColumns.filter((c) => !shown.includes(c.key));

/** Every agent's quality numbers, lowest success first, sortable by any column. */
export function QualityTable({ agents, period }: { agents: AgentMetrics[]; period: string }) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: 'successRate',
    direction: 'ascending',
  });
  const sortBy = (key: SortKey) =>
    setSort((s) => {
      const first = key === 'name' ? 'ascending' : 'descending';
      const flipped = s.direction === 'ascending' ? 'descending' : 'ascending';
      return { key, direction: s.key === key ? flipped : first };
    });
  return (
    <section className="panel">
      <h2 className="px-4 pt-3">Agents, {period}</h2>
      <div className="overflow-x-auto px-1">
        <table className="w-full text-sm" aria-label="Agent quality">
          <thead className="text-left text-xs text-muted">
            <tr>
              {[{ key: 'name' as SortKey, label: 'Agent' }, ...columns].map((c) => (
                <th
                  key={c.key}
                  className="px-3 py-2 font-normal whitespace-nowrap"
                  aria-sort={sort.key === c.key ? sort.direction : undefined}
                >
                  <button className="text-button" onClick={() => sortBy(c.key)}>
                    {c.label}
                    {sort.key === c.key && (sort.direction === 'ascending' ? ' ↑' : ' ↓')}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortAgents(agents, sort.key, sort.direction).map((a) => (
              <tr key={a.agentId} className="border-t border-line align-top">
                <td className="px-3 py-2">
                  <AgentName agent={a} />
                </td>
                {columns.map((c) => (
                  <td key={c.key} className="px-3 py-2">
                    <div className="flex items-start gap-3">
                      <MetricValue metric={a[c.key]} kind={c.kind} label={`${a.name} ${c.label}`} />
                      {c.key === 'successRate' && <RateBar rate={a.successRate.value} />}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel-footer">
        Counted by the day a run started (Europe/Berlin). &quot;no data&quot; means nothing to
        count, not zero. Click a number to see its runs, or an agent for more numbers.
      </div>
    </section>
  );
}

function AgentName({ agent: a }: { agent: AgentMetrics }) {
  return (
    <details>
      <summary className="cursor-pointer font-medium whitespace-nowrap">{a.name}</summary>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 py-1 text-xs">
        {more.map((c) => (
          <div key={c.key} className="contents">
            <dt className="text-muted">{c.label}</dt>
            <dd>
              <MetricValue metric={a[c.key]} kind={c.kind} label={`${a.name} ${c.label}`} />
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function RateBar({ rate }: { rate: number | null }) {
  if (rate === null) return null;
  return (
    <span aria-hidden className="mt-1.5 ml-auto block h-2 w-20 shrink-0 rounded-pill bg-panel-2">
      <span
        className="block h-full rounded-pill bg-accent"
        style={{ width: `${Math.round(rate * 100)}%` }}
      />
    </span>
  );
}
