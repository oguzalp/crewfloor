import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { choose } from './select';
import { signIn } from './sign-in';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

const open = async (page: Page, path: string, heading: string) => {
  await page.goto(path);
  const login = page.getByRole('button', { name: 'Open workspace' });
  const title = page.getByRole('heading', { name: heading, exact: true });
  await expect(title.or(login)).toBeVisible();
  if (await login.isVisible()) await signIn(page);
  await expect(title).toBeVisible();
};

const freshProject = async (page: Page, name: string) => {
  const response = await page.request.post('/api/v1/projects', {
    data: { name, path: `${process.cwd()}/test-results/budget-${randomUUID()}` },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as { id: string; name: string };
};

test('add, edit, refuse a duplicate and delete a project budget; save the per-run cap', async ({
  page,
}) => {
  await open(page, '/budget', 'Budget');
  const project = await freshProject(page, `Budget e2e ${Date.now().toString(36)}`);
  await page.reload();

  const dialog = page.getByRole('dialog');
  const add = async () => {
    await page.getByRole('button', { name: 'Add budget' }).first().click();
    await choose(dialog.getByLabel('Scope'), 'project');
    await choose(dialog.getByLabel('Target'), { label: project.name });
    await choose(dialog.getByLabel('Period'), 'month');
    await dialog.getByLabel('Limit (USD)').fill('12.5');
    await dialog.getByRole('button', { name: 'Save' }).click();
  };
  await add();
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('budget-row').filter({ hasText: project.name });
  await expect(row).toContainText('$0.00 spent · $0.00 held / $12.50');
  await expect(row).toContainText('project');
  await expect(row.getByRole('meter')).toHaveAttribute('data-state', 'ok');

  await add();
  await expect(dialog.getByRole('alert')).toContainText('This project already has a month budget');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await row.getByRole('button', { name: 'Edit' }).click();
  await dialog.getByLabel('Limit (USD)').fill('20');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('/ $20.00');

  const cap = page.getByLabel('Default per-run cap (USD)');
  const before = await cap.inputValue();
  await cap.fill('7.5');
  await page.getByRole('button', { name: 'Save cap' }).click();
  await expect(page.getByText('Per-run cap saved')).toBeVisible();
  await page.reload();
  await expect(cap).toHaveValue('7.5');
  await cap.fill(before);
  await page.getByRole('button', { name: 'Save cap' }).click();
  await expect(page.getByText('Per-run cap saved')).toBeVisible();

  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
});

test('a run blocked by a $0 budget shows the budget card, and Allow this run clears the block', async ({
  page,
}) => {
  await open(page, '/office', 'Office');
  const state = await (await page.request.get('/api/v1/state')).json();
  const active = (state.runs as { status: string }[]).filter((r) =>
    ['dispatching', 'running', 'waiting_approval'].includes(r.status),
  );
  test.skip(active.length >= 2, 'both execution slots are busy');

  // Dispatch only runs while the runner is online.
  const beat = await page.request.post('/api/v1/runner/heartbeat', {
    headers: { Authorization: `Bearer ${runnerToken}` },
    data: { protocolVersion: 1, providers: {}, activeRunIds: [], connections: {} },
  });
  expect(beat.ok()).toBe(true);
  const project = await freshProject(page, `Blocked e2e ${Date.now().toString(36)}`);
  const budget = await page.request.post('/api/v1/budgets', {
    data: { scope: 'project', scopeId: project.id, period: 'month', limitUsd: 0 },
  });
  expect(budget.ok()).toBe(true);
  const run = await (
    await page.request.post('/api/v1/runs', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        projectId: project.id,
        provider: 'codex',
        prompt: 'Budget fixture; do not execute',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      },
    })
  ).json();

  await expect(async () => {
    const snapshot = await (await page.request.get('/api/v1/state')).json();
    const approvals = snapshot.approvals as { runId: string; request: { kind?: string } }[];
    expect(approvals.some((a) => a.runId === run.id && a.request.kind === 'budget')).toBe(true);
  }).toPass({ timeout: 20000 });

  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();
  const card = page.locator('li', { hasText: run.id.slice(0, 8) });
  await expect(card).toContainText('budget');
  await expect(card).toContainText(`Budget limit reached: ${project.name}`);
  await expect(card).toContainText('for this run > $0.00 (month project budget)');
  await expect(card.getByRole('link', { name: 'Raise the limit' })).toHaveAttribute(
    'href',
    '/budget',
  );
  await expect(card.getByRole('button', { name: 'Wait' })).toBeVisible();
  await card.getByRole('button', { name: 'Allow this run' }).click();
  await expect(card).toHaveCount(0);

  const detail = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
  expect(detail.run.reason).toBeNull();
  // Cancel at once: after Allow the next tick may launch it into a slot.
  await page.request.post(`/api/v1/runs/${run.id}/cancel`, { data: {} });
});

test('By runtime lists this month per runtime with display names, raw id as fallback', async ({
  page,
}) => {
  const queries: string[] = [];
  // Mocked: real usage needs a runner to report it; the API grouping has its own integration test.
  await page.route('**/api/v1/usage?groupBy=runtime*', async (route) => {
    queries.push(route.request().url());
    const group = (key: string, costUsd: number) => ({ key, label: key, runs: 1, costUsd });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        groupBy: 'runtime',
        groups: [group('claude', 1.5), group('codex', 0.25), group('cursor', 0.1)],
        unknownRuns: 0,
      }),
    });
  });
  await open(page, '/budget', 'Budget');
  const tile = page.getByTestId('runtime-tile');
  await expect(tile).toContainText('Claude Agent SDK$1.50');
  await expect(tile).toContainText('Codex CLI$0.25');
  await expect(tile).toContainText('cursor$0.10');
  expect(queries[0]).toContain('tz=Europe%2FBerlin');
  expect(new URL(queries[0]).searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
});
