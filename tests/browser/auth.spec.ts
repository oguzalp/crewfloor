import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Runs in its own project after every other spec (playwright.config.ts): it removes the account.
// Only on the suite's own `_e2e` database, never on a stack WEB_URL points at.
test.skip(!!process.env.WEB_URL, 'Resets the account; runs only on the e2e stack');

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
// Removing the account makes the next sign-in (the teardown's) set the test account up again.
const removeAccount = () => sql`DELETE FROM users`;
test.beforeAll(removeAccount);
test.afterAll(async () => {
  await removeAccount();
  await sql.end();
});

test('setup, sign in, change password, sign out (#135)', async ({ page }) => {
  const username = 'e2e-owner';
  const first = 'first e2e password';
  const second = 'second e2e password';
  await page.goto('/office');
  // Next dev compiles the route on first visit.
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible({
    timeout: 60000,
  });
  await page.getByLabel('Setup token').fill('not the app token');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(first);
  await page.getByLabel('Repeat password').fill(first);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Incorrect setup token')).toBeVisible();

  // The address `crewfloor start` opens (#165) fills the token in and takes it off the address bar.
  const appToken =
    process.env.APP_TOKEN || /^APP_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1];
  await page.goto('about:blank');
  await page.goto(`/#setup=${encodeURIComponent(appToken || '')}`);
  await expect(page.getByLabel('Setup token')).toHaveValue(appToken || '');
  await expect(page).toHaveURL(/\/office$/);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(first);
  await page.getByLabel('Repeat password').fill(first);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();

  await page.goto('/settings/account');
  await expect(page.getByTestId('auth-session-row')).toContainText('This browser');
  await page.getByLabel('Current password').fill(first);
  await page.getByLabel('New password', { exact: true }).fill(second);
  await page.getByLabel('Repeat new password').fill(second);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('status')).toContainText('Password changed');

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(first);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.getByText('Incorrect username or password')).toBeVisible();
  await page.getByLabel('Password').fill(second);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  // Signed in again where it signed out.
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});
