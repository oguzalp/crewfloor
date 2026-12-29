import type { UsageBucket, UsageSeriesReport } from '@crewfloor/shared';
import { usd } from '../shell/lib/format';

/**
 * Figures and tables cover the running day, week or month (`current`), compared with the one before
 * up to the same point (`previous`); the charts cover `range`.
 */
export const periodNames: Record<
  UsageBucket,
  { current: string; previous: string; range: string }
> = {
  day: { current: 'today', previous: 'this time yesterday', range: 'last 30 days' },
  week: { current: 'this week', previous: 'this time last week', range: 'last 12 weeks' },
  month: { current: 'this month', previous: 'this time last month', range: 'last 12 months' },
};

/** "↑ 12 % vs this time yesterday"; without an earlier number there is nothing to compare with. */
export function change(now: number | null, before: number | null, bucket: UsageBucket) {
  const { previous } = periodNames[bucket];
  if (now === null || !before) return `No data by ${previous}`;
  const percent = Math.round((now / before - 1) * 100);
  const arrow = percent > 0 ? '↑ ' : percent < 0 ? '↓ ' : '';
  return `${arrow}${Math.abs(percent)} % vs ${previous}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the numbers of a report leave out or estimate, in one line. */
export function usageNotes(r: Pick<UsageSeriesReport, 'total' | 'unknownRuns'>) {
  return [
    r.total.estimatedCostUsd > 0 &&
      `${usd(r.total.estimatedCostUsd)} is estimated: those runs used a local sign-in, and your subscription is what you pay.`,
    r.unknownRuns > 0 &&
      `${plural(r.unknownRuns, 'run', 'runs')} with unknown usage ${r.unknownRuns === 1 ? 'is' : 'are'} not in these numbers.`,
    r.total.unpricedRows > 0 &&
      `${plural(r.total.unpricedRows, 'usage record has', 'usage records have')} tokens but no price, so the real cost is higher.`,
  ].filter((x): x is string => !!x);
}
