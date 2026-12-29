import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';
import { showView } from './tasks-page';

const suffix = Date.now().toString(36);
const post = async (page: Page, path: string, data: object) => {
  const response = await page.request.post(`/api/v1${path}`, { data });
  expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
  return response.json();
};
const header = (page: Page) =>
  page.getByRole('banner').getByRole('combobox', { name: 'Project', exact: true });
const pick = async (page: Page, name: string) => {
  await header(page).click();
  await page.keyboard.type(name);
  await page.getByRole('option', { name, exact: true }).click();
  await expect(header(page)).toHaveText(name);
};

test('the project of the top bar counts on every page, and only "All projects" asks', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  const made = [];
  for (const name of [`North ${suffix}`, `South ${suffix}`]) {
    const project = await post(page, '/projects', {
      name,
      path: `${process.cwd()}/test-results/${name.replace(' ', '-')}`,
    });
    await post(page, '/workflows', {
      name: `Flow ${name}`,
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
    const goal = await post(page, '/goals', { title: `Goal ${name}`, projectId: project.id });
    await post(page, '/tasks', { title: `Task ${name}`, description: '', goalId: goal.id });
    made.push(project);
  }
  await post(page, '/tasks', { title: `Loose ${suffix}`, description: '' });
  const agent = await post(page, '/agents', { name: `Hp${suffix}`.slice(0, 16), runtime: 'codex' });
  await page.reload();
  await pick(page, `North ${suffix}`);

  // Chat names the project and has no picker; the first message goes to that project.
  await page.goto(`/chat?agent=${agent.id}`);
  const main = page.getByRole('main');
  await expect(header(page)).toHaveText(`North ${suffix}`);
  await expect(main.getByText(`in North ${suffix}.`)).toBeVisible();
  await expect(main.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0);
  let sent: Record<string, unknown> = {};
  await page.route('**/api/v1/conversations', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 503, json: { error: 'Fixture: not sent' } });
  });
  await main.getByLabel('Message').fill('Fixture; do not execute');
  await main.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => sent.projectId).toBe(made[0].id);

  await page.goto('/workflows');
  await expect(main.getByText(`Flow North ${suffix}`).first()).toBeVisible();
  await expect(main.getByText(`Flow South ${suffix}`)).toHaveCount(0);

  await page.goto('/tasks');
  await showView(page, 'Board');
  await expect(main.getByText(`Task North ${suffix}`).first()).toBeVisible();
  await expect(main.getByText(`Loose ${suffix}`).first()).toBeVisible();
  await expect(main.getByText(`Task South ${suffix}`)).toHaveCount(0);

  await page.goto('/runs');
  await page.getByRole('button', { name: 'Launch agent', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Project', { exact: true })).toHaveText(`North ${suffix}`);
  await expect(dialog.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // With "All projects" the same form asks, and refuses to guess.
  await pick(page, 'All projects');
  await page.getByRole('button', { name: 'Launch agent', exact: true }).click();
  await dialog.getByLabel('What should the agent do?').fill('Fixture; do not execute');
  await dialog.getByRole('button', { name: 'Launch agent', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose a project');
  await choose(dialog.getByRole('combobox', { name: 'Project', exact: true }), made[1].id);
  await page.keyboard.press('Escape');

  // A phone has the same picker.
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(header(page)).toBeInViewport();
  await pick(page, `South ${suffix}`);
});
