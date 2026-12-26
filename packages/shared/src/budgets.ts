import { z } from 'zod';
import { round6 } from './usage';

/** Budget periods start at midnight in this zone (decision 5: a setting before open source). */
export const BUDGET_TIME_ZONE = 'Europe/Berlin';

export const budgetScopeSchema = z.enum(['agent', 'department', 'project', 'workspace']);
export const budgetPeriodSchema = z.enum(['day', 'week', 'month']);
export type BudgetScope = z.infer<typeof budgetScopeSchema>;
export type BudgetPeriod = z.infer<typeof budgetPeriodSchema>;

// numeric(12,4) holds at most 8 integer digits.
const usd = z.number().nonnegative('Budgets cannot be negative').max(99999999);
const warnPct = z.number().int().min(1).max(100).default(80);

export const budgetInputSchema = z
  .object({
    scope: budgetScopeSchema,
    scopeId: z.guid().nullable().default(null),
    period: budgetPeriodSchema,
    limitUsd: usd,
    warnPct,
  })
  .refine((b) => (b.scope === 'workspace') === (b.scopeId === null), {
    message: 'A workspace budget has no target; agent, department and project budgets need one',
    path: ['scopeId'],
  });
export type BudgetInput = z.infer<typeof budgetInputSchema>;

/** Only the amounts change; scope and period define the budget (delete and create to move it). */
export const budgetUpdateSchema = z
  .object({ limitUsd: usd, warnPct: warnPct.removeDefault() })
  .partial();

/** Stored in `settings.budget`; the cap reserved for runs whose agent sets no per-run cap. */
export const budgetPolicySchema = z.object({
  defaultRunCapUsd: z.number().positive().max(99999999).default(5),
});
export type BudgetPolicy = z.infer<typeof budgetPolicySchema>;

export type BudgetVerdict = 'ok' | 'warn' | 'block';

/** What reserving `cap` on top of `committed` does to a budget. */
export function budgetVerdict(
  committed: number,
  cap: number,
  limit: number,
  warnPct: number,
): BudgetVerdict {
  const after = round6(committed + cap);
  if (after > limit) return 'block';
  return after >= round6((limit * warnPct) / 100) ? 'warn' : 'ok';
}

export interface BudgetSummary extends BudgetInput {
  id: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  /** Settled, recorded cost of finished runs. */
  spentUsd: number;
  /** Held caps of active runs plus caps kept for finished runs with unknown usage. */
  heldUsd: number;
  unknownRuns: number;
  /** Recorded cost in this period of runs that started before the budget was added; not counted. */
  uncountedUsd: number;
  state: 'ok' | 'warn' | 'blocked';
}
