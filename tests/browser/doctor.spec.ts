import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('fix an agent from the Doctor panel, then undo it (#145c)', async ({ page }) => {
  const name = `Doc${Date.now().toString(36).slice(-6)}`;
  await page.goto('/settings/doctor');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Doctor', exact: true })).toBeVisible();

  const created = await page.request.post('/api/v1/agents', {
    data: { name, runtime: 'claude', effort: 'max', runCapUsd: 2 },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const effort = async () => (await (await page.request.get(`/api/v1/agents/${id}`)).json()).effort;
  try {
    await page.goto(`/settings/doctor?agent=${id}`);
    const row = page.getByTestId('doctor-finding').filter({ hasText: 'Effort is max' });
    await expect(row).toContainText('effort: max');
    await row.getByRole('button', { name: 'Fix' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('row', { name: 'Effort max high' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Apply fix' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toBeHidden();
    expect(await effort()).toBe('high');

    const toast = page.getByRole('status').filter({ hasText: 'Fixed: Effort is max' });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(toast).toBeHidden();
    await expect(row).toBeVisible();
    expect(await effort()).toBe('max');
  } finally {
    await page.request.delete(`/api/v1/agents/${id}`);
  }
});
