import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

test.beforeEach(async ({ page }) => signIn(page));

// #20: the agent's final answer is shown on the run page, not only in chat.
test('shows the final reply of an ended run', async ({ page }) => {
  const id = randomUUID();
  const run = {
    id,
    projectId: randomUUID(),
    taskId: null,
    provider: 'claude',
    prompt: 'Result fixture',
    status: 'completed',
    input: {},
    sessionId: null,
    worktree: null,
    error: null,
    reason: null,
    archivedAt: null,
    reply: 'ALP-1 is done. **PR opened**: see the link.',
  };
  await page.route(`**/api/v1/runs/${id}`, (route) => route.fulfill({ json: { run, events: [] } }));
  await page.goto(`/runs/${id}`);
  const chat = page.getByRole('region', { name: 'Conversation' });
  await expect(chat).toContainText('ALP-1 is done.');
  await expect(chat.locator('strong')).toHaveText('PR opened');
  await expect(page.getByRole('region', { name: 'Result' })).toContainText('Finished');
});

// A workflow step's prompt carries the whole issue: it folds, so the Result is on screen.
test('folds a long prompt so the result is in view, and unfolds on request', async ({ page }) => {
  const id = randomUUID();
  const prompt = `Implement this issue.\n\n${'A long issue description line.\n'.repeat(80)}`;
  const run = {
    id,
    projectId: randomUUID(),
    taskId: null,
    provider: 'claude',
    prompt,
    status: 'completed',
    input: {},
    sessionId: null,
    worktree: null,
    error: null,
    reason: null,
    archivedAt: null,
    reply: 'Folded fixture result.',
  };
  await page.route(`**/api/v1/runs/${id}`, (route) => route.fulfill({ json: { run, events: [] } }));
  await page.goto(`/runs/${id}`);
  await expect(page.getByRole('region', { name: 'Result' })).toBeInViewport();
  const toggle = page.getByRole('button', { name: 'Show full task' });
  await toggle.click();
  await expect(page.getByRole('button', { name: 'Show less' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('shows the step report as Markdown and copies it and the answer', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const id = randomUUID();
  const reply = '## Done\n\n- Added `tax`\n- **3 tests** pass';
  const run = {
    id,
    projectId: randomUUID(),
    taskId: null,
    provider: 'claude',
    prompt: 'Copy fixture',
    status: 'completed',
    input: {},
    sessionId: null,
    worktree: null,
    error: null,
    reason: null,
    archivedAt: null,
    reply,
    report: {
      status: 'success',
      source: 'structured',
      summary: 'Built the **tax** column.\n\n1. Schema\n2. Screen',
      warnings: ['Run `pnpm db:migrate`'],
      assumptions: [],
      questions: [],
      artifacts: [],
    },
  };
  await page.route(`**/api/v1/runs/${id}`, (route) => route.fulfill({ json: { run, events: [] } }));
  await page.goto(`/runs/${id}`);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const report = page.getByRole('region', { name: 'Step report' });
  await expect(report.locator('strong')).toHaveText('tax');
  await expect(report.locator('ol li')).toHaveCount(2);
  await expect(report.locator('code')).toHaveText('pnpm db:migrate');

  await page.getByRole('button', { name: 'Copy answer as Markdown' }).click();
  await expect.poll(clipboard).toBe(reply);
  await report.getByRole('button', { name: 'Copy step report as Markdown' }).click();
  await expect
    .poll(clipboard)
    .toBe(
      '**Success**\n\nBuilt the **tax** column.\n\n1. Schema\n2. Screen\n\n### Warnings\n\n- Run `pnpm db:migrate`',
    );
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/result-copy.png` });
});
