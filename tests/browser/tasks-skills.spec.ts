import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { choose } from './select';
import { signIn } from './sign-in';

test.beforeEach(async ({ page }) => {
  await page.goto('/tasks');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
});

// Tasks and skills portions of manager.spec.ts.
test('create a task and change its status', async ({ page }) => {
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const title = 'Browser fixture ' + Date.now();
  await page.getByLabel('Task title').fill(title);
  await page
    .getByLabel('Context and acceptance criteria')
    .fill('Created by the automated browser acceptance test.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.getByRole('link', { name: `Open task ${title}` });
  await expect(
    page.getByRole('region', { name: 'New' }).getByRole('link', { name: `Open task ${title}` }),
  ).toBeVisible();

  // Dragging a card onto another column changes its status (#189).
  await card.dragTo(page.getByRole('region', { name: 'In progress' }));
  await expect(
    page
      .getByRole('region', { name: 'In progress' })
      .getByRole('link', { name: `Open task ${title}` }),
  ).toBeVisible();

  // The drawer's status field does the same without a pointer.
  await card.click();
  const status = page.getByRole('dialog').getByLabel(`Status of ${title}`);
  await expect(status).toHaveAttribute('data-value', 'in_progress');
  await choose(status, 'done');
  await expect(status).toHaveAttribute('data-value', 'done');
  // The address names the task (#226), so it is still open after a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Close drawer' }).click();
  await expect(
    page.getByRole('region', { name: 'Done' }).getByRole('link', { name: `Open task ${title}` }),
  ).toBeVisible();
});

test('a task description is written and previewed as Markdown (#189)', async ({ page }) => {
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const title = 'Markdown fixture ' + Date.now();
  await page.getByLabel('Task title').fill(title);
  const brief = page.getByLabel('Context and acceptance criteria');
  await brief.fill('Ship it\n- [ ] tests pass\n');
  await brief.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bold (⌘B)' }).click();
  await expect(brief).toHaveValue('**Ship it\n- [ ] tests pass\n**');
  await brief.fill('**Ship it**\n\n- [ ] tests pass\n');
  await page.getByRole('tab', { name: 'Preview' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.md-preview strong')).toHaveText('Ship it');
  await expect(dialog.locator('.md-preview input[type="checkbox"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('link', { name: `Open task ${title}` }).click();
  await expect(page.getByRole('dialog', { name: title }).locator('strong')).toHaveText('Ship it');
});

test('a task starts a linked run in Launch and opens its run at /runs/<id>', async ({ page }) => {
  const title = 'Linked run fixture ' + Date.now();
  const task = await (
    await page.request.post('/api/v1/tasks', { data: { title, description: '' } })
  ).json();
  // A missing path makes any attached runner fail the run before a provider starts.
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: {
        name: 'Tasks fixture',
        path: `${process.cwd()}/test-results/tasks-${Date.now()}`,
      },
    })
  ).json();
  const run = await (
    await page.request.post('/api/v1/runs', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        projectId: project.id,
        taskId: task.id,
        provider: 'codex',
        prompt: 'Tasks fixture; do not execute',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      },
    })
  ).json();
  await page.reload();
  const card = page.getByRole('link', { name: `Open task ${title}` });
  await expect(page.getByRole('article').filter({ has: card })).toContainText(/codex: \w+/);

  await card.click();
  await page
    .getByRole('dialog', { name: title })
    .getByRole('button', { name: 'Start linked run' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Launch an agent' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();

  await card.click();
  await page.getByRole('dialog', { name: title }).getByRole('link', { name: /codex/ }).click();
  await expect(page).toHaveURL(new RegExp(`/runs/${run.id}$`), { timeout: 15000 });
  await expect(page.getByText('Tasks fixture; do not execute').first()).toBeVisible();
});

test('create a skill, save a second revision, compare and restore the first', async ({ page }) => {
  await page.getByRole('link', { name: 'Skills & Plugins', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Skills & Plugins', exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole('button', { name: 'Create skill', exact: true }).click();
  const slug = 'browser-fixture-' + Date.now();
  const first = `---\nname: ${slug}\ndescription: Explicit browser test fixture\n---\nTest instruction`;
  await page.getByLabel('Skill Markdown').fill(first);
  // Preview drops the frontmatter and renders the body; saving from Preview still works (#206).
  await page.getByRole('tab', { name: 'Preview' }).click();
  const preview = page.getByRole('dialog').locator('.md-preview');
  await expect(preview).toHaveText('Test instruction');
  await page.getByRole('button', { name: 'Save skill', exact: true }).click();
  await page.getByRole('heading', { name: slug }).click();
  await page.getByLabel('Skill Markdown').fill(first.replace('Test', 'Revised test'));
  await page.getByRole('button', { name: 'Save skill', exact: true }).click();
  const card = page.getByRole('button').filter({ has: page.getByRole('heading', { name: slug }) });
  await expect(card).toContainText('v2');

  await card.click();
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const v2 = page.locator('.revision-row').filter({ hasText: /^v2/ });
  await v2.getByRole('button', { name: 'Compare with previous' }).click();
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare).toContainText('- Test instruction');
  await expect(compare).toContainText('+ Revised test instruction');
  await page
    .locator('.revision-row')
    .filter({ hasText: /^v1/ })
    .getByRole('button', { name: 'Restore' })
    .click();
  await expect(page.getByLabel('Skill Markdown')).toHaveValue(first);
});

test('a stale save shows the conflict, keeps the draft and saves as the next version', async ({
  page,
}) => {
  const slug = 'conflict-fixture-' + Date.now();
  const content = `---\nname: ${slug}\ndescription: Conflict browser fixture\n---\nOriginal`;
  const skill = await (await page.request.post('/api/v1/skills', { data: { content } })).json();
  await page.goto('/skills');
  await page.getByRole('heading', { name: slug }).click();
  await page.request.put(`/api/v1/skills/${skill.id}`, {
    data: { content: content.replace('Original', 'Other editor'), revision: 1 },
  });
  const draft = content.replace('Original', 'My draft');
  await page.getByLabel('Skill Markdown').fill(draft);
  await page.getByRole('button', { name: 'Save skill', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Skill changed since it was opened');
  await expect(page.getByText('v2 is the latest. Your draft is kept below.')).toBeVisible();
  await expect(page.getByLabel('Skill Markdown')).toHaveValue(draft);
  await page.getByRole('button', { name: 'Compare with v2' }).click();
  await expect(page.getByRole('region', { name: 'Compare' })).toContainText('+ My draft');
  await page.getByRole('button', { name: 'Save as v3' }).click();
  const card = page.getByRole('button').filter({ has: page.getByRole('heading', { name: slug }) });
  await expect(card).toContainText('v3');
});

test('discover queues a runner command', async ({ page }) => {
  await page.goto('/skills');
  await page.getByRole('button', { name: 'Discover local skills', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Discovery queued on the host runner');
});
