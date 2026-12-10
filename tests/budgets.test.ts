import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  budgetInputSchema,
  budgetPolicySchema,
  budgetUpdateSchema,
  budgetVerdict,
} from '../packages/shared/src/index';

describe('budgetVerdict', () => {
  it('blocks only past the limit', () => {
    expect(budgetVerdict(8.5, 1.5, 10, 80)).toBe('warn');
    expect(budgetVerdict(8.5, 1.51, 10, 80)).toBe('block');
    // Floating point: 0.1 + 0.2 must not overshoot a 0.3 limit.
    expect(budgetVerdict(0.1, 0.2, 0.3, 100)).toBe('warn');
  });
  it('warns from exactly the threshold', () => {
    expect(budgetVerdict(6.5, 1.5, 10, 80)).toBe('warn');
    expect(budgetVerdict(6.49, 1.5, 10, 80)).toBe('ok');
    expect(budgetVerdict(0, 0, 10, 80)).toBe('ok');
  });
  it('treats a zero limit as "no spend": a zero cap fits, any other cap blocks', () => {
    expect(budgetVerdict(0, 0, 0, 80)).toBe('warn');
    expect(budgetVerdict(0, 0.01, 0, 80)).toBe('block');
  });
});

describe('budget schemas', () => {
  const base = { period: 'month', limitUsd: 10 };
  it('requires a null target for the workspace and a uuid otherwise', () => {
    expect(budgetInputSchema.parse({ ...base, scope: 'workspace' })).toMatchObject({
      scopeId: null,
      warnPct: 80,
    });
    expect(
      budgetInputSchema.safeParse({ ...base, scope: 'workspace', scopeId: randomUUID() }),
    ).toMatchObject({ success: false });
    for (const scope of ['agent', 'department', 'project']) {
      expect(budgetInputSchema.safeParse({ ...base, scope }).success).toBe(false);
      expect(budgetInputSchema.safeParse({ ...base, scope, scopeId: 'x' }).success).toBe(false);
      expect(budgetInputSchema.safeParse({ ...base, scope, scopeId: randomUUID() }).success).toBe(
        true,
      );
    }
  });
  it('rejects bad amounts, periods and thresholds', () => {
    const ok = { ...base, scope: 'workspace' };
    for (const bad of [{ limitUsd: -1 }, { period: 'year' }, { warnPct: 0 }, { warnPct: 101 }])
      expect(budgetInputSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    expect(budgetUpdateSchema.parse({})).toEqual({});
    expect(budgetUpdateSchema.safeParse({ limitUsd: -1 }).success).toBe(false);
  });
  it('defaults the run cap to $5 and refuses zero', () => {
    expect(budgetPolicySchema.parse({})).toEqual({ defaultRunCapUsd: 5 });
    expect(budgetPolicySchema.safeParse({ defaultRunCapUsd: 0 }).success).toBe(false);
  });
});
