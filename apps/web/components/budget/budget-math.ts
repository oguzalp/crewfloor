import { BUDGET_TIME_ZONE, type BudgetSummary } from '@crewfloor/shared';

const clamp = (x: number) => Math.min(100, Math.max(0, x));

/** Bar segment widths in percent; held is trimmed so spent + held never passes 100. */
export function budgetBar(b: {
  spentUsd: number;
  heldUsd: number;
  limitUsd: number;
  warnPct: number;
}) {
  if (b.limitUsd <= 0) {
    const spentPct = b.spentUsd > 0 ? 100 : 0;
    return { spentPct, heldPct: !spentPct && b.heldUsd > 0 ? 100 : 0, markerPct: clamp(b.warnPct) };
  }
  const spentPct = clamp((b.spentUsd / b.limitUsd) * 100);
  const heldPct = Math.min(100 - spentPct, clamp((b.heldUsd / b.limitUsd) * 100));
  return { spentPct, heldPct, markerPct: clamp(b.warnPct) };
}

/** Spent and held in percent of the limit; a zero limit is reached once money is committed. */
export function usedPercent(b: Pick<BudgetSummary, 'spentUsd' | 'heldUsd' | 'limitUsd'>) {
  const committed = b.spentUsd + b.heldUsd;
  if (b.limitUsd <= 0) return committed > 0 ? 100 : 0;
  return Math.round((committed / b.limitUsd) * 100);
}

/** Budgets closest to their limit first. */
export const byUse = (a: BudgetSummary, b: BudgetSummary) => usedPercent(b) - usedPercent(a);

const adding = (values: number[]) => {
  let total = 0;
  return values.map((v) => (total += v));
};

/** Daily cost split into the running totals of the last day's month and of the month before. */
export function monthTotals(days: string[], cost: number[]) {
  const last = days[days.length - 1];
  const month = last.slice(0, 7);
  const before = new Date(`${month}-01T00:00:00Z`);
  before.setUTCMonth(before.getUTCMonth() - 1);
  const previousMonth = before.toISOString().slice(0, 7);
  const of = (m: string) => adding(cost.filter((_, i) => days[i].startsWith(m)));
  return { month, previousMonth, current: of(month), previous: of(previousMonth) };
}

const berlin = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUDGET_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const parts = (d: Date) =>
  Object.fromEntries(berlin.formatToParts(d).map((p) => [p.type, p.value])) as Record<
    string,
    string
  >;

/** 00:00 on the 1st of the current month in the budget time zone (CET or CEST). */
export function berlinMonthStart(now: Date): Date {
  const { year, month } = parts(now);
  for (const offset of ['+01:00', '+02:00']) {
    const start = new Date(`${year}-${month}-01T00:00:00${offset}`);
    const p = parts(start);
    if (p.day === '01' && p.hour === '00' && p.minute === '00') return start;
  }
  throw new Error(`No month start found for ${BUDGET_TIME_ZONE}`);
}
