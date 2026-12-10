import { describe, it, expect } from 'vitest';
import type { UsageGroup, UsageReport } from '@crewfloor/shared';
import { spendTooltip, todaySpend } from '../apps/web/components/shell/use-today-spend';

const group = (over: Partial<UsageGroup>): UsageGroup => ({
  key: '2026-11-29',
  label: '2026-11-29',
  runs: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: null,
  cacheReadTokens: null,
  costUsd: 0,
  estimatedCostUsd: 0,
  providerCostUsd: null,
  unpricedRows: 0,
  ...over,
});
const report = (groups: UsageGroup[], unknownRuns = 0): UsageReport => ({
  groupBy: 'day',
  from: '2026-11-28T23:00:00.000Z',
  to: '2026-11-29T12:00:00.000Z',
  groups,
  unknownRuns,
});

describe('todaySpend', () => {
  it('sums recorded cost across day groups and is complete without missing data', () => {
    const spend = todaySpend(report([group({ costUsd: 1.25 }), group({ costUsd: 0.5 })]));
    expect(spend).toEqual({
      totalUsd: 1.75,
      estimatedUsd: 0,
      unpricedRows: 0,
      unknownRuns: 0,
      partial: false,
    });
    expect(spendTooltip(spend)).toBe('Recorded cost today (since local midnight)');
  });
  it('is zero for a day without usage', () => {
    expect(todaySpend(report([]))).toMatchObject({ totalUsd: 0, partial: false });
  });
  it.each([
    [
      'estimated cost',
      report([group({ estimatedCostUsd: 0.3 })]),
      '$0.30 estimated (local sign-in)',
    ],
    ['unpriced rows', report([group({ unpricedRows: 2 })]), '2 usage rows unpriced'],
    ['unknown runs', report([], 3), '3 runs with unknown usage'],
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
