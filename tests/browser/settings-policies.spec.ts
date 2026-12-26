import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const open = async (page: Page, path: string, heading: string) => {
  await page.goto(path);
  const login = page.getByRole('button', { name: 'Open workspace' });
  const title = page.getByRole('heading', { name: heading, exact: true });
  await expect(title.or(login)).toBeVisible();
  if (await login.isVisible()) await signIn(page);
  await expect(title).toBeVisible();
};

test('add a future price and see it listed', async ({ page }) => {
  const model = `e2e-model-${Date.now().toString(36)}`;
  // The old address still works (#204).
  await open(page, '/settings/prices', 'Price history');
  await page.getByRole('button', { name: 'Add price' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Model id').fill(model);
  for (const label of ['Input', 'Output', 'Cache write 5m', 'Cache write 1h', 'Cache read'])
    await dialog.getByLabel(`${label} (USD / 1M tokens)`).fill('1.5');
  await dialog.getByLabel('Valid from').fill('2099-01-01T00:00');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('price-row').filter({ hasText: model });
  await expect(row).toContainText('$1.50');
  await expect(row).toContainText('manual');
  // Not in force until 2099.
  await expect(row).not.toContainText('current');

  await page.getByRole('button', { name: 'Add price' }).click();
  await dialog.getByLabel('Model id').fill(model);
  for (const label of ['Input', 'Output', 'Cache write 5m', 'Cache write 1h', 'Cache read'])
    await dialog.getByLabel(`${label} (USD / 1M tokens)`).fill('1');
  await dialog.getByLabel('Valid from').fill('2020-01-01T00:00');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('A new price must start now or later');
});

test('saved codex defaults start a new agent switched to codex; retention moves to Policies', async ({
  page,
}) => {
  await open(page, '/settings/policies', 'Policies');
  const policies = page.locator('section', {
    has: page.getByRole('heading', { name: 'Policies' }),
  });
  await choose(policies.getByLabel('Default permissions for new agents'), 'codex');
  await policies.getByRole('group', { name: 'Run commands' }).getByText('Allow').click();
  await policies.getByRole('button', { name: 'Save defaults' }).click();
  await expect(page.getByText('Defaults saved')).toBeVisible();

  await open(page, '/agents', 'Agents');
  await page.getByRole('button', { name: 'New agent' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('radio', { name: /Codex CLI/ }).click();
  const bash = drawer.getByRole('group', { name: 'Run commands' });
  await expect(bash.getByRole('radio', { name: 'Allow' })).toBeChecked();
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  // Leave the workspace as it was.
  await open(page, '/settings/policies', 'Policies');
  await choose(policies.getByLabel('Default permissions for new agents'), 'codex');
  await policies.getByRole('button', { name: 'Reset to built-in' }).click();
  await expect(
    policies.getByRole('group', { name: 'Run commands' }).getByRole('radio', { name: 'Ask' }),
  ).toBeChecked();

  const storage = page.locator('section', {
    has: page.getByRole('heading', { name: 'Storage & diagnostics' }),
  });
  await expect(storage.getByLabel('Retention days')).toHaveCount(0);
  const days = policies.getByLabel('Retention days');
  const before = await days.inputValue();
  await days.fill('45');
  await policies.getByRole('button', { name: 'Save retention' }).click();
  await expect(policies).toContainText('45 days');
  await days.fill(before);
  await policies.getByRole('button', { name: 'Save retention' }).click();
  await expect(policies).toContainText(`${before} days`);
});
