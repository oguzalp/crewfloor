import type { Page } from '@playwright/test';

/** Picks an action of the Tasks page's More actions menu (#226). */
export async function tasksMenu(page: Page, action: string) {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

export const showView = (page: Page, view: 'Board' | 'List' | 'Goals') =>
  page
    .getByRole('group', { name: 'View', exact: true })
    .getByRole('button', { name: view })
    .click();
