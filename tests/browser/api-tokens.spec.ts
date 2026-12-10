import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('create an API token, copy it once, revoke it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const name = `E2E token ${Date.now().toString(36)}`;
  let createdId = '';
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/v1/api-tokens') && r.request().method() === 'POST' && r.ok())
      createdId = (await r.json()).id;
  });

  await page.goto('/settings/api-tokens');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'API tokens', exact: true })).toBeVisible();

  try {
    await page.getByRole('button', { name: 'Create token' }).click();
    const form = page.getByRole('dialog');
    await form.getByRole('textbox', { name: /^Name/ }).fill(name);
    await expect(form.getByRole('checkbox', { name: /^read/ })).toBeChecked();
    await expect(form.getByRole('checkbox', { name: /approvals:decide/ })).not.toBeChecked();
    await expect(form.getByLabel('Expires')).toHaveAttribute('data-value', '90');
    await form.getByRole('button', { name: 'Create token' }).click();

    const shown = page.getByRole('dialog', { name: `Token "${name}" created` });
    const raw = await shown.getByRole('textbox', { name: 'Token' }).inputValue();
    expect(raw).toMatch(/^cf_pat_[\w-]{43}$/);
    await expect(shown).toContainText('bearer_token_env_var = "CREWFLOOR_TOKEN"');
    await shown.getByRole('button', { name: 'Copy token' }).click();
    await expect(shown.getByRole('button', { name: 'Copy token' })).toContainText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(raw);
    await shown.getByRole('button', { name: 'Done' }).click();
    await expect(shown).toBeHidden();

    const row = page.getByTestId('api-token-row').filter({ hasText: name });
    await expect(row).toContainText(raw.slice(0, 12));
    await expect(row).not.toContainText(raw);
    await expect(row).toContainText('active');
    // Revoke is not cut off by sideways scrolling.
    await row.scrollIntoViewIfNeeded({ timeout: 5000 });
    await expect(row.getByRole('cell').first()).toBeInViewport({ ratio: 1 });
    await expect(row.getByRole('button', { name: 'Revoke' })).toBeInViewport({ ratio: 1 });
    page.once('dialog', (d) => void d.accept());
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toContainText('revoked');
    await expect(row.getByRole('button', { name: 'Revoke' })).toBeHidden();
  } finally {
    // Leaves no usable token behind even when an assertion above failed.
    if (createdId) await page.request.delete(`/api/v1/api-tokens/${createdId}`);
  }
});
