import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const post = async (page: Page, url: string, data: object) => {
  const response = await page.request.post(`/api/v1${url}`, { data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
};

test('#239: open tasks stay on the page, finished ones have their own view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const suffix = Date.now().toString(36);
  const project = await post(page, '/projects', {
    name: `Finished project ${suffix}`,
    path: `${process.cwd()}/test-results/finished-${suffix}`,
  });
  const role = `Finisher ${suffix}`;
  await post(page, '/agents', { name: `Fin${suffix}`, role, runtime: 'codex' });
  // Each step asks before it starts, so no run ever leaves the queue.
  const step = (name: string, transition: object) => ({
    name,
    targetKind: 'role',
    target: role,
    promptTemplate: 'Finished fixture; do not execute',
    approvalBefore: true,
    transition,
  });
  const workflow = await post(page, '/workflows', {
    name: `Finished ${suffix}`,
    projectId: project.id,
    enabled: true,
    steps: [
      step('Develop', { on_complete: { step: 'Review' } }),
      step('Review', { on_complete: { end: true } }),
    ],
  });
  const start = async (title: string) => {
    const task = await post(page, '/tasks', { title: `${title} ${suffix}` });
    const run = () => post(page, `/workflows/${workflow.id}/instances`, { taskId: task.id });
    return { run, first: await run() };
  };
  const cancel = (id: string) => post(page, `/workflows/${workflow.id}/instances/${id}/cancel`, {});
  const twice = await start('Ran twice');
  await cancel(twice.first.id);
  await cancel((await twice.run()).id);
  await cancel((await start('Ran once')).first.id);
  for (const n of [1, 2, 3, 4, 5, 6]) await start(`Open ${n}`);
  await page.reload();

  // The page: five open tasks and a button for the rest; the finished ones are one line.
  const card = page.getByRole('article', { name: `Workflow ${workflow.name}` });
  const open = card.getByRole('list', { name: 'Open tasks' }).getByRole('listitem');
  await expect(open).toHaveCount(5);
  await card.getByRole('button', { name: 'Show 1 more open' }).click();
  await expect(open).toHaveCount(6);
  await expect(card).toContainText('2 finished');
  await expect(card).toContainText(`Ran once ${suffix}`);
  await expect(card).not.toContainText(`Ran twice ${suffix}`);
  // A step shows only its tasks.
  await card.getByRole('button', { name: /^Review/ }).click();
  await expect(card).toContainText('No task is at Review now.');
  await card.getByRole('button', { name: /^Develop/ }).click();
  await expect(open).toHaveCount(6);
  await open.first().getByRole('button', { name: 'Answer' }).click();
  await expect(page.getByRole('tab', { name: /^Approvals/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Finished: one row per task, found by name and result.
  await card.getByRole('link', { name: 'Show finished' }).click();
  // The first visit compiles the page on a cold dev server.
  await expect(page).toHaveURL(new RegExp(`/workflows/${workflow.id}\\?view=finished$`), {
    timeout: 15_000,
  });
  const table = page.getByRole('table', { name: 'Finished tasks' });
  await expect(table.getByRole('rowheader')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Finished (2)' })).toBeVisible();
  await choose(page.getByLabel('Result'), { label: 'Done' });
  await expect(page.getByText('No finished task matches.')).toBeVisible();
  await choose(page.getByLabel('Result'), { label: 'All results' });
  await page.getByPlaceholder('Find a finished task…').fill('ran twice');
  await expect(table.getByRole('rowheader')).toHaveCount(1);
  await expect(table).toContainText('2 tries');

  // Its path in the diagram; Back returns to the list.
  await table.getByRole('button', { name: `Show the path of Ran twice ${suffix}` }).click();
  await expect(page.getByLabel('Show the path of')).toContainText(`Ran twice ${suffix}`);
  await expect(page.getByRole('figure', { name: 'Workflow diagram' })).toBeVisible();
  await page.goBack();
  await expect(table).toBeVisible();

  // Run again moves it to the open ones.
  await page.getByRole('button', { name: `Run Ran twice ${suffix} again` }).click();
  await expect(page.getByRole('button', { name: 'Finished (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Open (7)' }).click();
  await expect(page.getByRole('list', { name: 'Open tasks' })).toContainText(`Ran twice ${suffix}`);
});
