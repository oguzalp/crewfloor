import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const widths = [1280, 1024, 390];

/**
 * What is wider than its place: the page, its main part, or a panel, which hides the rest. Tables,
 * the board and diagrams scroll inside their own box, so they do not count.
 */
const tooWide = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main');
    const parts = [document.documentElement, main, ...document.querySelectorAll('main .panel')];
    return parts
      .filter((el) => el && el.scrollWidth > el.clientWidth + 1 && !el.querySelector('.react-flow'))
      .map((el) => `${el!.tagName} ${el!.className}: ${el!.scrollWidth} > ${el!.clientWidth}`);
  });

/** Loads each page once and measures it at every width; it settles as its data arrives. */
async function expectFits(page: Page, paths: string[]) {
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator('main').getByRole('heading').first()).toBeVisible({
      timeout: 15_000,
    });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 850 });
      await expect.poll(() => tooWide(page), { message: `${path} at ${width}px` }).toEqual([]);
    }
  }
}

test('#228: no main page is wider than the window', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const suffix = Date.now().toString(36);
  const post = async (url: string, data: object) => {
    const response = await page.request.post(`/api/v1${url}`, { data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  const project = await post('/projects', {
    name: `Narrow ${suffix}`,
    path: `${process.cwd()}/test-results/narrow-${suffix}`,
  });
  const server = await post('/mcp-servers', {
    name: `company-knowledge-base-${suffix}`,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@example/a-package-with-a-long-name'],
  });
  const workflow = await post('/workflows', {
    name: `Develop, review and merge ${suffix}`,
    projectId: project.id,
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target: `Nobody ${suffix}`,
        promptTemplate: 'Fixture; do not execute',
        transition: { on_complete: { end: true } },
      },
    ],
  });
  await expectFits(page, [
    '/agents',
    '/mcp',
    '/tasks',
    '/runs',
    '/chat',
    '/workflows',
    `/workflows/${workflow.id}`,
    `/workflows/${workflow.id}?view=finished`,
    '/calendar',
    '/skills',
    '/budget',
    '/sessions',
  ]);
  // The agent list and the office have headings of their own, so they are measured apart.
  await page.goto('/office');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 850 });
    await expect.poll(() => tooWide(page), { message: `/office at ${width}px` }).toEqual([]);
  }
  await page.request.delete(`/api/v1/mcp-servers/${server.id}`);
});

test('#228: every Settings section fits and can be reached at each width', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto('/settings/projects');
  await signIn(page);
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav).toBeVisible();
  const links = nav.getByRole('link');
  const paths = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')!));
  expect(paths.length).toBeGreaterThan(10);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 850 });
    // Nothing is cut off at the side: the tabs wrap.
    expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await expectFits(page, paths);
  // A phone gets one select instead of the tabs.
  await expect(nav).toBeHidden();
  await choose(page.getByRole('combobox', { name: 'Settings section' }), { label: 'Members' });
  await expect(page).toHaveURL(/\/settings\/members$/);
});

test('#228: on a phone, Chat opens its conversations above the thread', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto('/chat');
  await signIn(page);
  const filters = page.getByRole('group', { name: 'Chat filters' });
  await expect(page.getByRole('heading', { name: 'What should we work on?' })).toBeVisible();
  await expect(filters).toBeHidden();
  await page.getByRole('button', { name: 'Conversations' }).click();
  await expect(filters).toBeVisible();
  await page.getByRole('link', { name: 'New chat' }).click();
  await expect(filters).toBeHidden();
});
