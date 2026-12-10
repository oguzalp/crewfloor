import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

test('a goal on the Tasks board shows 0/3, then 1/3 when a linked task is done', async ({
  page,
}) => {
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();

  const suffix = Date.now().toString(36);
  const goal = `Goal fixture ${suffix}`;
  await page.getByRole('button', { name: 'New goal' }).click();
  await page.getByLabel('Goal title').fill(goal);
  await page.getByLabel('Why it matters').fill('Created by the browser test.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.getByRole('article', { name: `Goal ${goal}` });
  await expect(card).toContainText('0/0');

  const titles = [1, 2, 3].map((n) => `Goal task ${n} ${suffix}`);
  for (const title of titles)
    await page.request.post('/api/v1/tasks', { data: { title, description: '' } });
  await page.reload();
  // Goal and status live in the task drawer (#189).
  const drawer = page.getByRole('dialog');
  const edit = async (title: string, change: () => Promise<void>) => {
    await page.getByRole('button', { name: `Open task ${title}` }).click();
    await change();
    await drawer.getByRole('button', { name: 'Close drawer' }).click();
    await expect(drawer).toBeHidden();
  };
  for (const title of titles)
    await edit(title, () => choose(drawer.getByLabel(`Goal of ${title}`), { label: goal }));
  await expect(card).toContainText('0/3');

  await edit(titles[0], () => choose(drawer.getByLabel(`Status of ${titles[0]}`), 'done'));
  await expect(card).toContainText('1/3');

  await card.getByRole('button', { name: `Delete goal ${goal}` }).click();
  await expect(card).toBeHidden();
  await edit(titles[0], () =>
    expect(drawer.getByLabel(`Goal of ${titles[0]}`)).toHaveAttribute('data-value', ''),
  );
});
