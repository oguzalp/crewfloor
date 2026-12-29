import type { BudgetSummary, UsageSeriesReport } from '@crewfloor/shared';
import { usedPercent } from '../budget/budget-math';
import { compactNumber, groupId } from '../charts/chart-data';
import { usd } from '../shell/lib/format';

const head = 'px-3 py-2 text-right font-normal whitespace-nowrap';
const cell = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

/** What each agent spent and used in the period, largest spend first. */
export function AgentUsageTable({
  report: r,
  budgets,
  period,
}: {
  report: UsageSeriesReport;
  budgets: BudgetSummary[] | null;
  /** "today", "this week" or "this month". */
  period: string;
}) {
  if (!r.groups.length)
    return (
      <section className="panel px-4 py-3">
        <h2>Agents, {period}</h2>
        <p className="mt-1 text-sm text-muted">No run reported usage {period}.</p>
      </section>
    );
  const top = Math.max(...r.groups.map((g) => g.costUsd));
  const used = (agentId: string | null) => {
    const b = budgets?.find(
      (x) => x.scope === 'agent' && x.period === 'month' && x.scopeId === agentId,
    );
    return b ? usedPercent(b) : null;
  };
  return (
    <section className="panel">
      <h2 className="px-4 pt-3">Agents, {period}</h2>
      <div className="overflow-x-auto px-1 pb-1">
        <table className="w-full text-sm" aria-label="Usage by agent">
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left font-normal">Agent</th>
              <th className="px-3 py-2 text-left font-normal" colSpan={2}>
                Spend
              </th>
              <th className={head}>Share</th>
              <th className={head}>Tokens</th>
              <th className={head}>Runs</th>
              <th className={head}>Cost per run</th>
              <th className={head}>Budget this month</th>
            </tr>
          </thead>
          <tbody>
            {r.groups.map((g) => (
              <tr key={groupId(g)} className="border-t border-line">
                <td className="px-3 py-2 font-medium whitespace-nowrap">{g.label}</td>
                <td className="w-1/3 min-w-16 px-3 py-2">
                  <span
                    aria-hidden
                    className="block h-2 rounded-r-[4px] bg-accent"
                    style={{ width: top > 0 ? `${(g.costUsd / top) * 100}%` : 0 }}
                  />
                </td>
                <td className={cell}>{usd(g.costUsd)}</td>
                <td className={cell}>
                  {r.total.costUsd > 0 ? Math.round((g.costUsd / r.total.costUsd) * 100) : 0} %
                </td>
                <td className={cell}>{compactNumber(g.tokens)}</td>
                <td className={cell}>{g.runs}</td>
                <td className={cell}>{usd(g.costUsd / g.runs)}</td>
                <td className={cell}>
                  {used(g.key) === null ? (
                    <span className="text-muted">no limit</span>
                  ) : (
                    `${used(g.key)} %`
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
