import { describe, it, expect } from 'vitest';
import { berlinMonthStart, budgetBar } from '../apps/web/components/budget/budget-math';

describe('budgetBar', () => {
  it('splits spent and held under the warning threshold', () => {
    expect(budgetBar({ spentUsd: 20, heldUsd: 10, limitUsd: 100, warnPct: 80 })).toEqual({
      spentPct: 20,
      heldPct: 10,
      markerPct: 80,
    });
  });
  it('reaches the marker exactly at the warning threshold', () => {
    const bar = budgetBar({ spentUsd: 60, heldUsd: 20, limitUsd: 100, warnPct: 80 });
    expect(bar.spentPct + bar.heldPct).toBe(bar.markerPct);
  });
  it('clamps to 100 over the limit and trims held first', () => {
    expect(budgetBar({ spentUsd: 90, heldUsd: 30, limitUsd: 100, warnPct: 80 })).toEqual({
      spentPct: 90,
      heldPct: 10,
      markerPct: 80,
    });
    expect(budgetBar({ spentUsd: 150, heldUsd: 5, limitUsd: 100, warnPct: 80 })).toEqual({
      spentPct: 100,
      heldPct: 0,
      markerPct: 80,
    });
  });
  it('fills a zero limit once anything is committed, and stays empty otherwise', () => {
    expect(budgetBar({ spentUsd: 0, heldUsd: 0, limitUsd: 0, warnPct: 80 })).toMatchObject({
      spentPct: 0,
      heldPct: 0,
    });
    expect(budgetBar({ spentUsd: 0, heldUsd: 5, limitUsd: 0, warnPct: 80 })).toMatchObject({
      spentPct: 0,
      heldPct: 100,
    });
    expect(budgetBar({ spentUsd: 1, heldUsd: 5, limitUsd: 0, warnPct: 80 })).toMatchObject({
      spentPct: 100,
      heldPct: 0,
    });
  });
});

describe('berlinMonthStart', () => {
  it('uses CET in winter', () => {
    expect(berlinMonthStart(new Date('2026-11-26T12:00:00Z')).toISOString()).toBe(
      '2026-10-31T23:00:00.000Z',
    );
  });
  it('uses CEST in summer', () => {
    expect(berlinMonthStart(new Date('2026-04-15T12:00:00Z')).toISOString()).toBe(
      '2026-03-31T22:00:00.000Z',
    );
  });
  it('follows the Berlin calendar when UTC is still in the previous month', () => {
    expect(berlinMonthStart(new Date('2026-11-30T23:30:00Z')).toISOString()).toBe(
      '2026-11-30T23:00:00.000Z',
    );
  });
});
