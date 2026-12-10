import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { signIn } from './sign-in';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

// The real restore round trip stops the web server this test runs against; it is manual evidence.
test('Back up now enqueues a command; restore is gated by RESTORE', async ({ page }) => {
  const file = `crewfloor-e2e-${Date.now().toString(36)}.sql`;
  const beat = () =>
    page.request.post('/api/v1/runner/heartbeat', {
      headers: { Authorization: `Bearer ${runnerToken}` },
      data: {
        protocolVersion: 1,
        providers: {},
        activeRunIds: [],
        backups: [{ file, size: 2097152, modifiedAt: new Date().toISOString() }],
      },
    });
  expect((await beat()).status()).toBe(200);

  await page.goto('/settings/backup');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Backup & restore', exact: true })).toBeVisible();
  await expect(async () => {
    await beat();
    await expect(page.getByLabel('Backup files')).toContainText(file, { timeout: 1500 });
  }).toPass({ timeout: 20000 });

  const queued = page.waitForResponse('**/api/v1/settings/backup');
  await page.getByRole('button', { name: 'Back up now' }).click();
  expect((await queued).status()).toBe(202);
  await expect(page.getByText('Backup queued')).toBeVisible();

  // Never let this test queue a real restore.
  let sent: unknown;
  await page.route('**/api/v1/settings/restore', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 409, json: { error: 'Finish or cancel unfinished runs' } });
  });
  const card = page.getByRole('group', { name: 'Restore' });
  const restore = card.getByRole('button', { name: 'Restore…' });
  // A real runner re-posts its own backup list every 2 s, so pick the fixture file right after a beat.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await beat();
    await expect(page.getByLabel('Backup files')).toContainText(file, { timeout: 1500 });
    await card.getByLabel('Backup file').click();
    await page
      .getByRole('listbox')
      .locator(`[role="option"][data-value="${file}"]`)
      .click({ timeout: 1500 });
  }).toPass({ timeout: 20000 });
  await expect(card.getByLabel('Backup file')).toHaveAttribute('data-value', file);
  await expect(restore).toBeDisabled();
  await card.getByLabel('Type RESTORE to confirm').fill('restore');
  await expect(restore).toBeDisabled();
  await card.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await expect(restore).toBeEnabled();
  await restore.click();
  await expect(card).toContainText('Finish or cancel unfinished runs');
  expect(sent).toEqual({ file, confirm: 'RESTORE' });
});

test('the API refuses unconfirmed restores and unreported files', async ({ page }) => {
  await page.goto('/settings/backup');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Backup & restore', exact: true })).toBeVisible();
  const post = (data: unknown) => page.request.post('/api/v1/settings/restore', { data });
  expect((await post({ file: 'crewfloor-x.sql', confirm: 'restore' })).status()).toBe(400);
  expect((await post({ file: '../.env', confirm: 'RESTORE' })).status()).toBe(400);
  const unknown = await post({ file: 'crewfloor-never-reported.sql', confirm: 'RESTORE' });
  expect(unknown.status()).toBe(409);
});
