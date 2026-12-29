import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';
import { showView } from './tasks-page';

test('a goal in the Goals view shows 0/3, then 1/3 when a linked task is done', async ({
  page,
}) => {
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();

  const suffix = Date.now().toString(36);
  const goal = `Goal fixture ${suffix}`;
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: `Goal home ${suffix}`, path: `${process.cwd()}/test-results/home-${suffix}` },
    })
  ).json();
  await page.reload();
  await showView(page, 'Goals');
  await page.getByRole('button', { name: 'New goal' }).click();
  await page.getByLabel('Goal title').fill(goal);
  await page.getByLabel('Why it matters').fill('Created by the browser test.');
  // "All projects" is on, so the form asks for the goal's project.
  await choose(page.getByRole('dialog').getByRole('combobox', { name: 'Project' }), project.id);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.getByRole('region', { name: `Goal ${goal}` });
  await expect(card).toContainText('0/0');

  const titles = [1, 2, 3].map((n) => `Goal task ${n} ${suffix}`);
  for (const title of titles)
    await page.request.post('/api/v1/tasks', { data: { title, description: '' } });
  await page.reload();
  // The view is kept over a reload; tasks without a goal are in a group of their own.
  await page.getByRole('button', { name: 'No goal' }).click();
  // Goal and status live in the task drawer (#189).
  const drawer = page.getByRole('dialog');
  const edit = async (title: string, change: () => Promise<void>) => {
    await page.getByRole('link', { name: `Open task ${title}` }).click();
    await change();
    await drawer.getByRole('button', { name: 'Close drawer' }).click();
    await expect(drawer).toBeHidden();
  };
  for (const title of titles)
    await edit(title, () => choose(drawer.getByLabel(`Goal of ${title}`), { label: goal }));
  await expect(card).toContainText('0/3');
  // Only the first goal is open until you choose.
  const toggle = card.getByRole('button', { name: goal }).first();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();

  await edit(titles[0], () => choose(drawer.getByLabel(`Status of ${titles[0]}`), 'done'));
  await expect(card).toContainText('1/3');

  await expect(card.getByRole('list').getByRole('listitem')).toHaveCount(3);
  page.once('dialog', (d) => void d.accept());
  await card.getByRole('button', { name: `Delete goal ${goal}` }).click();
  await expect(card).toBeHidden();
  await edit(titles[0], () =>
    expect(drawer.getByLabel(`Goal of ${titles[0]}`)).toHaveAttribute('data-value', ''),
  );
});

test('#154: Run goal previews the goal’s tasks without labels and starts them in its project', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const post = async (url: string, data: object) => {
    const response = await page.request.post(`/api/v1${url}`, { data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  const project = await post('/projects', {
    name: `Goal project ${suffix}`,
    path: `${process.cwd()}/test-results/goal-${suffix}`,
  });
  // No agent has the role, so a started task waits instead of running.
  const workflow = await post('/workflows', {
    name: `Goal workflow ${suffix}`,
    projectId: project.id,
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target: `Nobody ${suffix}`,
        promptTemplate: 'Goal fixture; do not execute',
        transition: { on_complete: { end: true } },
      },
    ],
  });
  await post(`/workflows/${workflow.id}/enable`, {});
  const goal = await post('/goals', { title: `Run me ${suffix}`, projectId: project.id });
  await post('/tasks', { title: `In goal ${suffix}`, description: '', goalId: goal.id });
  await post('/tasks', { title: `Not in goal ${suffix}`, description: '' });
  await page.reload();

  await showView(page, 'Goals');
  const card = page.getByRole('region', { name: `Goal Run me ${suffix}` });
  await expect(card).toContainText(`Goal project ${suffix}`);
  await card.getByRole('button', { name: `Run goal Run me ${suffix}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Run goal' });
  await expect(dialog.getByLabel('Project', { exact: true })).toHaveText(`Goal project ${suffix}`);
  await expect(dialog.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Workflow', { exact: true })).toContainText(workflow.name);
  await expect(dialog.getByLabel('Label', { exact: true })).toBeHidden();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByRole('list', { name: 'Start order' }).getByRole('listitem')).toHaveText([
    `In goal ${suffix}`,
  ]);
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText('running');
  await card.getByRole('button', { name: 'Pause' }).click();
  await expect(card).toContainText('Batch paused');
  await card.getByRole('button', { name: 'Cancel batch' }).click();
  await expect(card.getByRole('button', { name: `Run goal Run me ${suffix}` })).toBeVisible();
});

test('#222: Run goal asks for an agent in a project without a workflow', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  const post = async (url: string, data: object) => {
    const response = await page.request.post(`/api/v1${url}`, { data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  const project = await post('/projects', {
    name: `No workflow ${suffix}`,
    path: `${process.cwd()}/test-results/alone-${suffix}`,
  });
  const agent = await post('/agents', {
    name: `Solo ${suffix}`,
    role: 'developer',
    runtime: 'claude',
  });
  const goal = await post('/goals', { title: `Alone ${suffix}`, projectId: project.id });
  await post('/tasks', { title: `Solo task ${suffix}`, description: '', goalId: goal.id });
  await page.reload();

  await showView(page, 'Goals');
  // Previewed twice and never started: no run, and still one workflow behind it.
  for (const _ of [1, 2]) {
    await page.getByRole('button', { name: `Run goal Alone ${suffix}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Run goal' });
    await expect(dialog).toContainText('This project has no workflow yet');
    await expect(dialog.getByLabel('Workflow', { exact: true })).toBeHidden();
    await expect(dialog.getByLabel('Parallel limit')).toBeHidden();
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Choose an agent');
    await dialog.getByLabel('Agent', { exact: true }).click();
    await page.getByRole('option', { name: agent.name }).click();
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(
      dialog.getByRole('list', { name: 'Start order' }).getByRole('listitem'),
    ).toHaveText([`Solo task ${suffix}`]);
    await dialog.getByRole('button', { name: 'Back' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  const workflows = await (await page.request.get('/api/v1/workflows')).json();
  expect(workflows.filter((w: { projectId: string }) => w.projectId === project.id)).toMatchObject([
    { singleAgentId: agent.id },
  ]);
});
