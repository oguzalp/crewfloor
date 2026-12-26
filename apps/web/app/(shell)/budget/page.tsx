import { BudgetScreen } from '../../../components/budget/budget-screen';
import { isBudgetTab } from '../../../components/budget/budget-tab-names';

/** `?tab=budgets` opens a tab directly, as the approval card's "Raise the limit" does. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  return <BudgetScreen initialTab={isBudgetTab(tab) ? tab : 'usage'} />;
}
