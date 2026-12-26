import { BUDGET_TIME_ZONE, type BudgetSummary } from '@crewfloor/shared';
import { usd } from '../shell/lib/format';
import { budgetBar, usedPercent } from './budget-math';

// The server's state decides the colour, so the bar never disagrees with dispatch.
const stateColour = {
  ok: 'bg-status-working',
  warn: 'bg-status-waiting',
  blocked: 'bg-status-stopped',
} as const;

/** One budget on one line; the bar shows spent, held (faded) and where the warning starts. */
export function BudgetRow({
  budget: b,
  onEdit,
  onDelete,
}: {
  budget: BudgetSummary;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const bar = budgetBar(b);
  const colour = stateColour[b.state];
  // periodEnd is midnight in Berlin, so the Berlin calendar date is the reset day.
  const resets = new Date(b.periodEnd).toLocaleDateString('en-GB', {
    timeZone: BUDGET_TIME_ZONE,
    day: 'numeric',
    month: 'short',
  });
  // An agent's monthly budget is the usual kind; anything else says what it is.
  const kind = b.scope === 'agent' && b.period === 'month' ? '' : `${b.scope} · ${b.period} · `;
  const notes = [
    b.heldUsd > 0 && `${usd(b.heldUsd)} held for runs that are active or have unknown usage.`,
    b.uncountedUsd > 0 &&
      `${usd(b.uncountedUsd)} was spent before this budget was added and does not count.`,
  ].filter(Boolean);
  return (
    <li
      data-testid="budget-row"
      className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-t border-line px-3 py-3 lg:grid-cols-[12rem_1fr_10rem_3rem_auto]"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{b.label}</p>
        <p className="text-xs text-faint">
          {kind}resets {resets}
        </p>
      </div>
      <div
        role="meter"
        aria-label={`${b.label} budget used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(bar.spentPct + bar.heldPct)}
        data-state={b.state}
        className="relative col-span-full row-start-2 h-2 overflow-hidden rounded-pill bg-panel-2 lg:col-span-1 lg:row-start-auto"
      >
        <div
          className={`absolute inset-y-0 left-0 ${colour}`}
          style={{ width: `${bar.spentPct}%` }}
        />
        <div
          className={`absolute inset-y-0 opacity-40 ${colour}`}
          style={{ left: `${bar.spentPct}%`, width: `${bar.heldPct}%` }}
        />
        <div
          className="absolute inset-y-0 w-0.5 bg-text"
          style={{ left: `${bar.markerPct}%` }}
          title={`Warn at ${b.warnPct} %`}
        />
      </div>
      <p className="text-right text-sm tabular-nums">
        {usd(b.spentUsd)} / {usd(b.limitUsd)}
      </p>
      <p className="hidden text-right text-sm tabular-nums lg:block">{usedPercent(b)} %</p>
      <div className="col-span-full flex gap-4 lg:col-span-1">
        <button className="text-button" onClick={onEdit}>
          Edit
        </button>
        <button className="text-button" onClick={onDelete}>
          Delete
        </button>
      </div>
      {(notes.length > 0 || b.unknownRuns > 0) && (
        <p className="col-span-full text-xs text-muted">
          {b.unknownRuns > 0 && (
            <span className="text-[var(--status-waiting-text)]">
              {b.unknownRuns} {b.unknownRuns === 1 ? 'run' : 'runs'} with unknown usage.{' '}
            </span>
          )}
          {notes.join(' ')}
        </p>
      )}
    </li>
  );
}
