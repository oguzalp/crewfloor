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
