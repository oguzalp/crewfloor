import { describe, it, expect } from 'vitest';
import type { BudgetSummary } from '@crewfloor/shared';
import {
  berlinMonthStart,
  budgetBar,
  byUse,
  monthTotals,
  usedPercent,
} from '../apps/web/components/budget/budget-math';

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

describe('usedPercent and byUse', () => {
  const budget = (spentUsd: number, heldUsd: number, limitUsd: number) =>
    ({ spentUsd, heldUsd, limitUsd }) as BudgetSummary;
  it('counts held money and goes past 100', () => {
    expect(usedPercent(budget(11.81, 3, 50))).toBe(30);
    expect(usedPercent(budget(15, 5, 10))).toBe(200);
    expect(usedPercent(budget(0, 0, 0))).toBe(0);
    expect(usedPercent(budget(0, 5, 0))).toBe(100);
  });
  it('puts the budget closest to its limit first', () => {
    const [low, high, over] = [budget(1, 0, 10), budget(4, 4, 10), budget(12, 0, 10)];
    expect([low, high, over].sort(byUse)).toEqual([over, high, low]);
  });
});

describe('monthTotals', () => {
  it('adds up this month and the month before, across a new year', () => {
    const days = [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ];
    expect(monthTotals(days, [9, 1, 2, 0, 0.5, 0.25])).toEqual({
      month: '2027-01',
      previousMonth: '2026-12',
      current: [0.5, 0.75],
      previous: [1, 3, 3],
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
