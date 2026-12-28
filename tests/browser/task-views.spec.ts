import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';
import { showView } from './tasks-page';

test('#226: board, list and goals show the same tasks, and a task has an address', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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
    name: `Views ${suffix}`,
    path: `${process.cwd()}/test-results/views-${suffix}`,
  });
  const goal = await post('/goals', { title: `Launch ${suffix}`, projectId: project.id });
  const first = await post('/tasks', { title: `B first ${suffix}`, goalId: goal.id });
  const second = await post('/tasks', { title: `A second ${suffix}`, goalId: goal.id });
  const put = await page.request.put(`/api/v1/tasks/${second.id}/dependencies`, {
    data: { refs: [first.id] },
  });
  expect(put.ok()).toBeTruthy();
  await page.reload();

  // Board: it starts in the top third, and the card names and links what it waits for.
  const board = page.getByRole('region', { name: 'New', exact: true });
  await expect(board).toBeVisible();
  expect((await board.boundingBox())!.y).toBeLessThan(300);
  const waits = board
    .getByRole('article')
    .filter({ hasText: `A second ${suffix}` })
    .getByRole('link', { name: `TASK · ${first.id.slice(0, 8)}` });
  await waits.click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText(`B first ${suffix}`);
  await expect(page).toHaveURL(new RegExp(`task=${first.id}`));
  await page.goBack();
  await expect(drawer).toBeHidden();

  // The address opens the task, also on another page, and closing it stays there.
  await page.goto(`/agents?task=${second.id}`);
  await expect(drawer).toContainText(`A second ${suffix}`);
  await drawer.getByRole('button', { name: 'Close drawer' }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/agents$/);
  await page.goto('/tasks?task=00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('dialog', { name: 'Task not found' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();

  // List: the goal filter leaves two rows; sorting by name turns them around.
  await showView(page, 'List');
  await choose(page.getByLabel('Show goal'), { label: goal.title });
  const titles = page.getByRole('table', { name: 'Tasks' }).getByRole('rowheader');
  await page.getByRole('button', { name: 'Task', exact: true }).click();
  await expect(titles).toHaveText([`A second ${suffix}`, `B first ${suffix}`]);
  await page.getByRole('button', { name: 'Task', exact: true }).click();
  await expect(titles).toHaveText([`B first ${suffix}`, `A second ${suffix}`]);
  await choose(page.getByLabel(`Status of B first ${suffix}`), 'done');
  await expect(page.getByRole('table', { name: 'Tasks' })).not.toContainText('Waits for');

  // #227: a priority changes in the list and on the card, and sorts both.
  await choose(page.getByLabel(`Priority of A second ${suffix}`), 'urgent');
  await page.getByRole('button', { name: 'Priority', exact: true }).click();
  await expect(titles).toHaveText([`A second ${suffix}`, `B first ${suffix}`]);
  await showView(page, 'Board');
  const cards = page.getByRole('region', { name: 'New', exact: true }).getByRole('article');
  await expect(cards.first()).toContainText(`A second ${suffix}`);
  await choose(page.getByLabel(`Priority of A second ${suffix}: Urgent`), 'low');
  await expect(page.getByLabel(`Priority of A second ${suffix}: Low`)).toBeVisible();
  await expect(drawer).toBeHidden();

  // The view is kept over a reload; the goal lists its tasks and takes a new one.
  await showView(page, 'Goals');
  await page.reload();
  const section = page.getByRole('region', { name: `Goal Launch ${suffix}` });
  await expect(section).toContainText('1/2 done');
  const toggle = section.getByRole('button', { name: `Launch ${suffix}` }).first();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await section.getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Task title').fill(`Third ${suffix}`);
  await choose(page.getByRole('dialog').getByLabel('Priority', { exact: true }), 'high');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(section).toContainText('1/3 done');
  await expect(section.getByRole('listitem')).toHaveCount(3);
  await expect(section.getByRole('listitem').first()).toContainText(`Third ${suffix}`);
});
