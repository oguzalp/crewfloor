export const budgetTabs = ['usage', 'budgets', 'quality'] as const;
export type BudgetTab = (typeof budgetTabs)[number];
export const isBudgetTab = (x: unknown): x is BudgetTab =>
  (budgetTabs as readonly unknown[]).includes(x);
