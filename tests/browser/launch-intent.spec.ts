import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test.beforeEach(async ({ page }) => {
  await page.goto('/runs');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Runs', exact: true })).toBeVisible();
});

// Ported from manager.spec.ts: the shell must keep the am-intent-<sha256> key stable.
test('reuses a launch intent after an uncertain response and browser reload', async ({ page }) => {
  // Intercept every launch: this fixture must never invoke a paid provider.
  const keys: string[] = [];
  await page.route('**/api/v1/runs', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Fixture: uncertain transport' }),
    });
  });
  const projectResponse = await page.request.post('/api/v1/projects', {
    data: {
      name: 'Browser launch fixture',
      path: `${process.cwd()}/test-results/launch-fixture-${Date.now()}`,
    },
  });
  expect(projectResponse.ok()).toBe(true);
  const project = await projectResponse.json();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Runs', exact: true })).toBeVisible();
  const launch = async () => {
    await page.getByRole('button', { name: 'Launch agent', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await choose(dialog.getByRole('combobox', { name: 'Project', exact: true }), project.id);
    await dialog
      .getByLabel('What should the agent do?')
      .fill('Browser transport fixture; do not execute');
    await dialog.getByRole('button', { name: 'Launch agent', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Fixture: uncertain transport');
  };
  await launch();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Runs', exact: true })).toBeVisible();
  await launch();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
});
