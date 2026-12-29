import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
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
  await page.getByRole('button', { name: /^On this Mac/ }).click();
  await page.getByRole('button', { name: 'Discover local skills', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Discovery queued on the host runner');
});

test('long descriptions keep cards short, and one search covers every tab', async ({ page }) => {
  const id = Date.now().toString(36);
  const long = 'Use this when the text is long. '.repeat(30).trim();
  for (const [slug, description] of [
    [`long-${id}`, `${long} needle${id}`],
    [`short-${id}`, 'Short'],
  ])
    await page.request.post('/api/v1/skills', {
      data: { content: `---\nname: ${slug}\ndescription: ${description}\n---\nBody` },
    });
  const token =
    process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1];
  const found = [
    { slug: `long-${id}`, path: `/Users/me/.agents/skills/long-${id}/SKILL.md` },
    { slug: `found-${id}`, path: `/Users/me/.agents/skills/found-${id}/SKILL.md` },
  ].map((s) => ({ ...s, description: `${long} needle${id}` }));
  const posted = await page.request.post('/api/v1/runner/catalog', {
    headers: { Authorization: `Bearer ${token}` },
    data: found,
  });
  expect(posted.ok()).toBe(true);

  await page.goto('/skills');
  const card = (slug: string) => page.locator('.skill-card', { hasText: slug });
  const height = async (slug: string) => (await card(slug).boundingBox())!.height;
  await expect(card(`long-${id}`)).toContainText('Not used yet');
  expect(await height(`long-${id}`)).toBeLessThan(140);
  expect(await height(`short-${id}`)).toBe(await height(`long-${id}`));

  // The search ignores letter case and counts matches on every tab.
  await page.getByLabel('Search name or description…').fill(`NEEDLE${id}`);
  await expect(card(`short-${id}`)).toBeHidden();
  await expect(page.getByRole('button', { name: /^Library/ })).toHaveText('Library1');
  await expect(page.getByRole('button', { name: /^Plugins/ })).toHaveText('Plugins0');
  const tab = page.getByRole('button', { name: /^On this Mac/ });
  await expect(tab).toHaveText('On this Mac2');
  await tab.click();

  const rows = page.getByTestId('catalog-item');
  await expect(rows.filter({ hasText: `long-${id}` })).toContainText('In library');
  const row = rows.filter({ hasText: `found-${id}` });
  expect((await row.boundingBox())!.height).toBeLessThan(60);
  await expect(row.locator('code')).toHaveCount(0);
  await row.getByRole('button', { name: `found-${id}`, expanded: false }).click();
  await expect(row.locator('code')).toHaveText(found[1]!.path);
  await row.getByRole('button', { name: `Import copy of found-${id}` }).click();
  await expect(page.getByRole('status')).toContainText('Import queued');
  // The tab is remembered.
  await page.reload();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
});
