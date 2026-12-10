import type { Locator } from '@playwright/test';

/**
 * Picks an option in a SelectField (#189), the token-styled replacement for a
 * native <select>: opens the trigger, then clicks the option by value or label.
 * Mirrors Playwright's `selectOption(value | { label })`.
 */
export async function choose(trigger: Locator, option: string | { label: string }) {
  await trigger.click();
  const list = trigger.page().getByRole('listbox');
  const item =
    typeof option === 'string'
      ? list.locator(`[role="option"][data-value="${option.replace(/"/g, '\\"')}"]`)
      : list.getByRole('option', { name: option.label, exact: true });
  await item.click();
}
