import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('add a runner, rename it, see it in the project dialog, revoke and delete it (#67, #269)', async ({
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

    // This address is only for this computer, so the dialog offers no command for another machine.
    const shown = page.getByRole('dialog', { name: `Set up ${name}` });
    await expect(shown).toContainText('Other machines cannot reach this Crewfloor');
    await expect(shown.getByTestId('setup-command')).toHaveCount(0);
    await shown.getByText('Set up by hand with a token').click();
    const raw = /RUNNER_TOKEN=(\S+)/.exec(await shown.locator('pre').innerText())![1];
    expect(raw).toMatch(/^cf_run_/);
    await shown.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(shown).toBeHidden();

    const row = page.getByTestId('runner-row').filter({ hasText: name });
    await expect(row).toContainText('offline');
    await expect(row).toContainText(raw.slice(0, 12));
    await expect(row).not.toContainText(raw);

    const action = async (choice: string) => {
      await row.getByRole('button', { name: /^Actions for/ }).click();
      await page.getByRole('menuitem', { name: choice }).click();
    };
    await action('Edit');
    await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill(`${name} renamed`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(row).toContainText(`${name} renamed`);
    await action('New setup command');
    await expect(page.getByRole('dialog', { name: `Set up ${name} renamed` })).toBeVisible();
    await page.keyboard.press('Escape');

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
    await action('Revoke');
    await expect(row).toContainText('revoked');

    page.once('dialog', (d) => {
      expect(d.message()).toContain(`Delete ${name} renamed?`);
      void d.accept();
    });
    await action('Delete');
    await expect(row).toBeHidden();
    await page.getByRole('button', { name: 'Actions for This machine' }).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Edit']);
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

test('a hosted Crewfloor lets you switch on your own CLI sign-ins (#272)', async ({ page }) => {
  const sent: object[] = [];
  let signIn272 = 'off';
  // The e2e stack is not hosted, so this answers as a hosted API would.
  await page.route(/\/api\/v1\/runners(\/[\w-]+)?$/, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      sent.push(body);
      signIn272 = body.signIn;
      return route.fulfill({ json: { ok: true } });
    }
    const response = await route.fetch();
    const rows = await response.json();
    await route.fulfill({
      response,
      json: Array.isArray(rows)
        ? rows.map((r: object) => ({ ...r, signIn: signIn272, signInOwner: null }))
        : rows,
    });
  });
  await page.goto('/settings/runners');
  await signIn(page);
  const row = page.getByTestId('runner-row').filter({ hasText: 'This machine' });
  await expect(row).toContainText('Off', { timeout: 60000 });
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('combobox', { name: /sign-ins on this machine/ }).click();
  await page.getByRole('option', { name: 'Mine: for runs that I start' }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('Yours');
  expect(sent).toMatchObject([{ signIn: 'mine' }]);
});
