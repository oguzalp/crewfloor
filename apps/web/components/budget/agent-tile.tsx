import { PanelHeading } from '../shell/common';
import { usd } from '../shell/lib/format';
import { contextText } from '../agents/context-cost';
import { useMonthUsage } from './budget-tiles';

/** This month's recorded cost per agent, with what its setup costs per run. */
export function AgentTile() {
  const { report, error } = useMonthUsage('agent');
  return (
    <section className="panel" data-testid="agent-tile">
      <PanelHeading title="By agent" />
      <div className="flex flex-col gap-1 px-3 pb-3">
        {error && <p className="error-text">{error}</p>}
        {!report && !error && <p className="subtle">Loading usage…</p>}
        {report && !report.groups.length && <p className="subtle">No usage this month.</p>}
        {!!report?.groups.length && (
          <ul className="flex flex-col gap-1">
            {report.groups.map((g) => (
              <li key={g.key ?? g.label} className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{g.label}</span>
                <span className="font-mono text-xs text-muted">{contextText(g) ?? '—'}</span>
                <span className="font-mono">{usd(g.costUsd)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
