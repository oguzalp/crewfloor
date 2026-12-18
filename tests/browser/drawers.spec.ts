import { test, expect, type Locator } from '@playwright/test';
import { signIn } from './sign-in';

const width = (el: Locator) => el.evaluate((n) => Math.round(n.getBoundingClientRect().width));

test.use({ viewport: { width: 1440, height: 900 } });

test('a drawer opens wide, drags wider, remembers the width and resets on double-click', async ({
  page,
}) => {
  await page.goto('/mcp');
  await signIn(page);
  await page.getByRole('button', { name: 'MCP server' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  expect(await width(drawer)).toBe(640);

  const handle = drawer.getByRole('separator', { name: 'Resize drawer' });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x - 300, box.y + 200, { steps: 5 });
  await page.mouse.up();
  expect(await width(drawer)).toBeGreaterThan(900);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'MCP server' }).click();
  expect(await width(drawer)).toBeGreaterThan(900);

  await drawer.getByRole('separator', { name: 'Resize drawer' }).dblclick();
  await expect.poll(() => width(drawer)).toBe(640);
});

test('the agent editor uses the large drawer and never scrolls sideways', async ({ page }) => {
  await page.goto('/agents');
  await signIn(page);
  await page.getByRole('button', { name: 'New agent' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('Runtime and model').first()).toBeVisible();
  expect(await width(drawer)).toBe(792); // clamp(720px, 55vw, 1000px) at 1440px
  const sideways = await drawer
    .locator('.drawer-scroll')
    .evaluate((n) => n.scrollWidth - n.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
});

test('the side panel resizes with the keyboard and keeps the width', async ({ page }) => {
  await page.goto('/tasks');
  await signIn(page);
  const panel = page.getByRole('complementary', { name: 'Side panel' });
  await expect(panel).toBeVisible();
  const before = await width(panel);
  await panel.getByRole('separator', { name: 'Resize side panel' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => width(panel)).toBe(before + 64);
  await page.reload();
  await expect.poll(() => width(panel)).toBe(before + 64);
  await panel.getByRole('separator', { name: 'Resize side panel' }).press('Enter');
  await expect.poll(() => width(panel)).toBe(before);
});
