import { test, expect } from '@playwright/test';

test.skip(process.env.NODE_ENV === 'production', '/design is a dev-only reference page');

test('design page renders every token and component in both themes', async ({ page }) => {
  await page.goto('/design');
  await expect(page.getByRole('heading', { name: 'Design tokens' })).toBeVisible();
  const darkPanel = page.locator('.design-theme-panel[data-theme="dark"]');
  const lightPanel = page.locator('.design-theme-panel[data-theme="light"]');
  await expect(darkPanel.getByRole('heading', { name: 'Dark theme' })).toBeVisible();
  await expect(lightPanel.getByRole('heading', { name: 'Light theme' })).toBeVisible();
  await page.screenshot({ path: 'test-results/design-both-themes.png', fullPage: true });

  // Each panel must render with its own forced colour scheme, not the page's.
  await expect(darkPanel).toHaveCSS('color-scheme', 'dark');
  await expect(lightPanel).toHaveCSS('color-scheme', 'light');

  // #206: page components, in both themes.
  for (const [panel, theme] of [
    [darkPanel, 'dark'],
    [lightPanel, 'light'],
  ] as const) {
    await expect(panel.getByRole('heading', { level: 1, name: 'Tasks' })).toHaveCount(1);
    await expect(panel.getByRole('heading', { name: 'No runs yet.' })).toBeVisible();
    await expect(
      panel.getByRole('status', { name: `Loading example (${theme} theme)` }),
    ).toBeVisible();
  }

  await lightPanel.getByRole('button', { name: 'Open dialog' }).click();
  const dialog = lightPanel.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'test-results/design-dialog-light.png' });
});

test('the Open Graph image responds as a PNG', async ({ request }) => {
  const res = await request.get('/opengraph-image');
  expect(res.ok()).toBe(true);
  expect(res.headers()['content-type']).toContain('image/png');
});
