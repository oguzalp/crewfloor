import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';
import { tasksMenu } from './tasks-page';
import { choose } from './select';

// Search and link lookup need a runner and a real tracker, so only those two replies are canned.
test('search a tracker, import what is ticked, and paste a link', async ({ page }) => {
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const suffix = Date.now().toString(36).toUpperCase();
  const connection = await page.request.post('/api/v1/connections', {
    data: {
      name: `E2E import ${suffix}`,
      kind: 'github_token',
      credentialRef: `CREWFLOOR_E2E_MISSING_IMPORT_${suffix}`,
    },
  });
  expect(connection.ok(), await connection.text()).toBeTruthy();
  const source = await page.request.post('/api/v1/task-sources', {
    data: {
      name: `Picked ${suffix}`,
      kind: 'github',
      importMode: 'pick',
      connectionId: (await connection.json()).id,
      config: { owner: 'octo', repo: `r${suffix}` },
    },
  });
  expect(source.ok(), await source.text()).toBeTruthy();
  const { id } = await source.json();
  const task = (n: number) => ({
    externalId: String(n),
    url: `https://github.com/octo/r${suffix}/issues/${n}`,
    title: `Result ${n}`,
    status: 'new',
  });
  await page.route(`**/api/v1/task-sources/${id}/search`, async (route) => {
    const { cursor } = route.request().postDataJSON();
    await route.fulfill({
      json: cursor
        ? { tasks: [task(3)], cursor: null }
        : { tasks: [task(1), task(2)], cursor: '2' },
    });
  });
  await page.route('**/api/v1/task-imports', async (route) => {
    await route.fulfill({
      status: 404,
      json: { error: 'No tracker here holds that item' },
    });
  });

  await page.reload();
  await tasksMenu(page, 'Import tasks');
  const drawer = page.getByRole('dialog');
  await choose(drawer.getByLabel('Tracker'), { label: `Picked ${suffix}` });
  await drawer.getByRole('button', { name: 'Search' }).click();
  await drawer.getByLabel('Result 1').check();
  await drawer.getByRole('button', { name: 'Load more' }).click();
  await drawer.getByLabel('Result 3').check();
  const imported = page.waitForRequest(`**/api/v1/task-sources/${id}/import`);
  await drawer.getByRole('button', { name: 'Import 2 selected' }).click();
  expect((await imported).postDataJSON()).toEqual({ externalIds: ['1', '3'] });
  await expect(drawer.getByRole('button', { name: 'Import selected' })).toBeDisabled();

  await drawer.getByLabel('Paste a link').fill('ENG-1');
  await drawer.getByRole('button', { name: 'Import link' }).click();
  await expect(drawer.getByRole('alert')).toHaveText('No tracker here holds that item');
});
