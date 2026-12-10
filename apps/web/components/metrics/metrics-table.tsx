'use client';
import { useState } from 'react';
import { PanelHeading } from '../shell/common';
import { Button } from '../ui/button';
import { metricColumns, sortAgents, type SortDirection, type SortKey } from './metrics-format';
import { MetricValue, useAgentMetrics } from './metric-value';

const periods = [7, 30, 90];
const columns = [{ key: 'name' as SortKey, label: 'Agent' }, ...metricColumns];

/** DESIGN#budget: every agent's quality numbers for 7, 30 or 90 days, sortable by any column. */
export function MetricsTable() {
  const [days, setDays] = useState(30);
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: 'name',
    direction: 'ascending',
  });
  const { report, error } = useAgentMetrics(days);
  const sortBy = (key: SortKey) =>
    setSort((s) => ({
      key,
      direction:
        s.key === key
          ? s.direction === 'ascending'
            ? 'descending'
            : 'ascending'
          : key === 'name'
            ? 'ascending'
            : 'descending',
    }));
  const picker = (
    <div role="group" aria-label="Period" className="flex gap-1">
      {periods.map((p) => (
        <Button
          key={p}
          size="sm"
          variant={p === days ? undefined : 'outline'}
          aria-pressed={p === days}
          onClick={() => setDays(p)}
        >
          {p} days
        </Button>
      ))}
    </div>
  );
  return (
    <section className="panel">
      <PanelHeading title="Agent quality" count={report?.agents.length} right={picker} />
      {error && <p className="error-text px-3">{error}</p>}
      {!report && !error && <p className="subtle px-3">Loading metrics…</p>}
      {report && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Agent quality">
            <thead className="text-left text-xs text-muted">
              <tr>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    className="px-3 py-1 font-normal"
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
              {sortAgents(report.agents, sort.key, sort.direction).map((a) => (
                <tr key={a.agentId} className="border-t border-line align-top">
                  <td className="px-3 py-2">{a.name}</td>
                  {metricColumns.map((c) => (
                    <td key={c.key} className="px-3 py-2">
                      <MetricValue metric={a[c.key]} kind={c.kind} label={`${a.name} ${c.label}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-footer">
        Counted by the day a run started (Europe/Berlin). &quot;no data&quot; means nothing to
        count, not zero. Click a number to see its runs.
      </div>
    </section>
  );
}
