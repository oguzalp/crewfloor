import { describe, it, expect } from 'vitest';
import type { UsageSeriesGroup } from '@crewfloor/shared';
import {
  assignSlots,
  bucketLabel,
  bucketTitle,
  chartSeries,
  compactNumber,
  groupId,
  topGroups,
  usdTick,
} from '../apps/web/components/charts/chart-data';
import { change, usageNotes } from '../apps/web/components/usage/usage-format';

const group = (key: string | null, costUsd: number, tokens = costUsd * 100) =>
  ({
    key,
    label: key ?? 'No agent',
    costUsd,
    tokens,
    costSeries: [costUsd, 0],
    tokenSeries: [0, tokens],
  }) as UsageSeriesGroup;

describe('topGroups', () => {
  it('keeps six, by the larger of the cost share and the token share', () => {
    const groups = [9, 8, 7, 6, 5, 4, 3].map((c) => group(`g${c}`, c));
    // Free to run, but by far the most tokens: it must not hide in Other on the token chart.
    const top = topGroups([...groups, group('free', 0, 100000)]).map((g) => g.key);
    expect(top).toEqual(['free', 'g9', 'g8', 'g7', 'g6', 'g5']);
  });
});

describe('assignSlots', () => {
  it('keeps colours when the order changes and reuses only free ones', () => {
    const first = assignSlots({}, ['a', 'b', 'c']);
    expect(first).toEqual({ a: 0, b: 1, c: 2 });
    const second = assignSlots(first, ['c', 'd', 'a']);
    expect(second).toMatchObject({ c: 2, a: 0, d: 1 });
    // b comes back after d took its colour.
    const third = assignSlots(second, ['a', 'b', 'c', 'd']);
    expect(new Set(['a', 'b', 'c', 'd'].map((k) => third[k])).size).toBe(4);
    expect(third).toMatchObject({ a: 0, c: 2 });
  });
});

describe('chartSeries', () => {
  const slotsOf = (groups: UsageSeriesGroup[]) => assignSlots({}, topGroups(groups).map(groupId));
  it('sums what is left as Other, so the columns add up to the total', () => {
    const groups = [9, 8, 7, 6, 5, 4, 3, 2].map((c) => group(`g${c}`, c));
    const series = chartSeries(groups, 'costSeries', slotsOf(groups));
    expect(series).toHaveLength(7);
    expect(series[6]).toMatchObject({ label: 'Other (2)', color: 'var(--chart-other)' });
    expect(series.reduce((sum, s) => sum + s.values[0], 0)).toBe(44);
    expect(new Set(series.map((s) => s.color)).size).toBe(7);
  });
  it('names a single leftover group and runs without an agent', () => {
    const groups = [9, 8, 7, 6, 5, 4, 3].map((c, i) => group(i ? `g${c}` : null, c));
    const series = chartSeries(groups, 'tokenSeries', slotsOf(groups));
    expect(series[0].label).toBe('No agent');
    expect(series[6]).toMatchObject({ label: 'g3', values: [0, 300] });
  });
});

describe('labels', () => {
  it('names buckets', () => {
    expect(bucketLabel('2026-12-26', 'day')).toBe('26 Dec');
    expect(bucketLabel('2026-12-01', 'month')).toBe('Dec 26');
    expect(bucketTitle('2026-12-21', 'week')).toBe('Week of 21 Dec 2026');
    expect(bucketTitle('2026-12-01', 'month')).toBe('Dec 2026');
  });
  it('shortens numbers', () => {
    expect(compactNumber(1234567)).toBe('1.2M');
    expect(compactNumber(950)).toBe('950');
    expect(usdTick(1500)).toBe('$1,500');
    expect(usdTick(0.5)).toBe('$0.50');
  });
  it('compares with the period before only when there is one', () => {
    expect(change(12, 10, 'day')).toBe('↑ 20 % vs previous 30 days');
    expect(change(5, 10, 'week')).toBe('↓ 50 % vs previous 12 weeks');
    expect(change(5, 0, 'month')).toBe('No data for the previous 12 months');
    expect(change(null, 3, 'month')).toBe('No data for the previous 12 months');
  });
  it('says what the numbers leave out', () => {
    const report = (estimatedCostUsd: number, unpricedRows: number, unknownRuns: number) =>
      usageNotes({ total: { estimatedCostUsd, unpricedRows } as never, unknownRuns });
    expect(report(0, 0, 0)).toEqual([]);
    expect(report(1.5, 2, 1)).toEqual([
      expect.stringContaining('$1.50 is estimated'),
      '1 run with unknown usage is not in these numbers.',
      expect.stringContaining('2 usage records have tokens but no price'),
    ]);
  });
});
