import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('add a runner, see it listed and in the project dialog, revoke and delete it (#67)', async ({
  page,
}) => {
  const name = `E2E runner ${Date.now().toString(36)}`;
  let createdId = '';
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/v1/runners') && r.request().method() === 'POST' && r.ok())
      createdId = (await r.json()).runner.id;
  });

  await page.goto('/settings/runners');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Runners', exact: true })).toBeVisible({
    timeout: 60000,
  });
  await expect(page.getByTestId('runner-row').filter({ hasText: 'This machine' })).toContainText(
    'Default',
  );

  try {
    await page.getByRole('button', { name: 'Add runner' }).click();
    const form = page.getByRole('dialog');
    await form.getByRole('textbox', { name: /^Name/ }).fill(name);
    await form.getByRole('button', { name: 'Add runner' }).click();

    const shown = page.getByRole('dialog', { name: `Runner "${name}" added` });
    const raw = await shown.getByRole('textbox', { name: 'Token' }).inputValue();
    expect(raw).toMatch(/^cf_run_/);
    await expect(shown).toContainText(`RUNNER_TOKEN=${raw}`);
    await shown.getByRole('button', { name: 'Done' }).click();
    await expect(shown).toBeHidden();

    const row = page.getByTestId('runner-row').filter({ hasText: name });
    await expect(row).toContainText('offline');
    await expect(row).toContainText(raw.slice(0, 12));
    await expect(row).not.toContainText(raw);

    // A second live runner makes the project dialog offer a runner.
    await page.goto('/settings/projects');
    await page.getByRole('button', { name: 'Add project' }).click();
    await page.getByRole('dialog').getByRole('tab', { name: 'Existing folder' }).click();
    await expect(page.getByRole('dialog').getByLabel('Runner')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    await page.goto('/settings/runners');
    page.once('dialog', (d) => {
      expect(d.message()).toContain('ends interrupted');
      void d.accept();
    });
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toContainText('revoked');
    await expect(row.getByRole('button', { name: 'Revoke' })).toBeHidden();

    page.once('dialog', (d) => {
      expect(d.message()).toContain(`Delete ${name}?`);
      void d.accept();
    });
    await row.getByRole('button', { name: `Delete ${name}` }).click();
    await expect(row).toBeHidden();
    await expect(
      page
        .getByTestId('runner-row')
        .filter({ hasText: 'This machine' })
        .getByRole('button', { name: /^Delete/ }),
    ).toHaveCount(0);
  } finally {
    // Leaves no usable runner token behind even when an assertion above failed.
    if (createdId) await page.request.delete(`/api/v1/runners/${createdId}`);
  }
});

test('platform tools ask for the run token, not a login (#266)', async ({ request }) => {
  const path = '/api/v1/runner/runs/11111111-1111-4111-8111-111111111111/platform/read_task';
  const refused = await request.post(path, { data: {} });
  expect(refused.status()).toBe(401);
  expect((await refused.json()).error).toBe('Invalid run token');
});
