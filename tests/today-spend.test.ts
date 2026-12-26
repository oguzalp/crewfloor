import { describe, it, expect } from 'vitest';
import type { UsageSeriesReport } from '@crewfloor/shared';
import { spendTooltip, todaySpend } from '../apps/web/components/shell/use-today-spend';

const report = (
  total: Partial<UsageSeriesReport['total']> = {},
  unknownRuns = 0,
): UsageSeriesReport => {
  const totals = {
    runs: 1,
    costUsd: 0,
    estimatedCostUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    tokens: 0,
    unpricedRows: 0,
    ...total,
  };
  return {
    by: 'runtime',
    bucket: 'day',
    from: '2026-11-28T23:00:00.000Z',
    to: '2026-11-29T12:00:00.000Z',
    timeZone: 'Europe/Berlin',
    buckets: ['2026-11-29'],
    groups: [],
    total: { ...totals, costSeries: [], tokenSeries: [], runSeries: [] },
    previous: totals,
    unknownRuns,
  };
};

describe('todaySpend', () => {
  it('takes the total of the day and is complete without missing data', () => {
    const spend = todaySpend(report({ costUsd: 1.75 }));
    expect(spend).toEqual({
      totalUsd: 1.75,
      estimatedUsd: 0,
      unpricedRows: 0,
      unknownRuns: 0,
      partial: false,
    });
    expect(spendTooltip(spend)).toBe('Cost today');
  });
  it('says which part is estimated; that part is in the total', () => {
    const spend = todaySpend(report({ costUsd: 1, estimatedCostUsd: 0.3 }));
    expect(spend).toMatchObject({ totalUsd: 1, partial: false });
    expect(spendTooltip(spend)).toBe(
      'Cost today, including $0.30 estimated for local sign-in runs',
    );
  });
  it.each([
    ['unpriced rows', report({ unpricedRows: 2 }), '2 usage rows unpriced'],
    ['unknown runs', report({}, 3), '3 runs with unknown usage'],
  ])('marks the total partial on %s', (_, r, text) => {
    const spend = todaySpend(r);
    expect(spend.partial).toBe(true);
    expect(spendTooltip(spend)).toContain(text);
    expect(spendTooltip(spend)).toContain('lower bound');
  });
  it('explains a missing figure', () => {
    expect(spendTooltip(null)).toBe("Today's spend is unavailable");
  });
});
