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
  await open(page, '/budget?tab=budgets', 'Budget');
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
  await expect(row).toContainText('$0.00 / $12.50');
  await expect(row).toContainText('project · month · resets');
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
    '/budget?tab=budgets',
  );
  await expect(card.getByRole('button', { name: 'Wait' })).toBeVisible();
  await card.getByRole('button', { name: 'Allow this run' }).click();
  await expect(card).toHaveCount(0);

  const detail = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
  expect(detail.run.reason).toBeNull();
  // Cancel at once: after Allow the next tick may launch it into a slot.
  await page.request.post(`/api/v1/runs/${run.id}/cancel`, { data: {} });
});

/** The running bucket alone, with other numbers per period; an empty day by default. */
const runningReport = (bucket: string) => {
  const report = seriesReport('agent', bucket);
  const costUsd = { day: 0, week: 2, month: 3 }[bucket]!;
  const runs = costUsd ? 1 : 0;
  return {
    ...report,
    buckets: report.buckets.slice(-1),
    groups: costUsd ? [{ ...report.groups[0], costUsd, runs, tokens: 2e6 }] : [],
    total: { ...report.total, costUsd, runs, tokens: costUsd ? 2e6 : 0 },
    previous: { ...report.previous, runs: 2, costUsd: 4 },
  };
};

/** Two groups over three buckets; the API itself has its own integration test. */
const seriesReport = (by: string, bucket: string) => {
  const zero = { runs: 0, costUsd: 0, estimatedCostUsd: 0, inputTokens: 0, outputTokens: 0 };
  const totals = { ...zero, cacheWriteTokens: 0, cacheReadTokens: 0, tokens: 0, unpricedRows: 0 };
  const group = (key: string, label: string, cost: number[], tokens: number[]) => ({
    ...totals,
    key,
    label,
    runs: 2,
    costUsd: cost.reduce((a, b) => a + b, 0),
    tokens: tokens.reduce((a, b) => a + b, 0),
    costSeries: cost,
    tokenSeries: tokens,
  });
  const names = {
    agent: ['Ada fixture', 'Quinn fixture'],
    model: ['big-model', 'small-model'],
    runtime: ['claude', 'cursor'],
  }[by]!;
  return {
    by,
    bucket,
    from: '2026-12-23T23:00:00Z',
    to: '2026-12-26T12:00:00Z',
    timeZone: 'Europe/Berlin',
    buckets: ['2026-12-24', '2026-12-25', '2026-12-26'],
    groups: [
      group(names[0], names[0], [1, 0, 2], [1e6, 0, 2e6]),
      group(names[1], names[1], [0.5, 0, 0], [4e6, 0, 0]),
    ],
    total: {
      ...totals,
      runs: 4,
      costUsd: 3.5,
      estimatedCostUsd: 2,
      tokens: 7e6,
      cacheReadTokens: 6e6,
      inputTokens: 1e6,
      costSeries: [1.5, 0, 2],
      tokenSeries: [5e6, 0, 2e6],
      runSeries: [3, 0, 1],
    },
    previous: { ...totals, runs: 2, costUsd: 7, tokens: 3.5e6 },
    unknownRuns: 1,
  };
};

test('Usage charts cost and tokens per agent, model and runtime for each period', async ({
  page,
}) => {
  const queries: URLSearchParams[] = [];
  await page.route('**/api/v1/usage/series*', async (route) => {
    const q = new URL(route.request().url()).searchParams;
    queries.push(q);
    const json =
      q.get('count') === '1' && q.get('by') === 'agent'
        ? runningReport(q.get('bucket')!)
        : seriesReport(q.get('by')!, q.get('bucket')!);
    await route.fulfill({ status: 200, json });
  });
  await open(page, '/budget', 'Budget');
  await expect(page.getByRole('region', { name: 'Spend, today' })).toContainText(
    '$0.00↓ 100 % vs this time yesterday',
  );
  await expect(page.getByText('No run reported usage today.')).toBeVisible();
  // The chart keeps its whole range, with that range's total and what it leaves out.
  await expect(page.getByText('Last 30 days: $3.50', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Last 30 days: 1 run with unknown usage is not in these numbers.'),
  ).toBeVisible();

  // The chart reads out column by column from the keyboard.
  const chart = page.getByRole('application');
  await expect(chart).toHaveAccessibleName(/Cost by agent, last 30 days: \$3\.50 in total/);
  await chart.focus();
  await expect(page.getByText('24 Dec 2026')).toBeVisible();
  await expect(page.locator('.recharts-tooltip-wrapper')).toContainText('Quinn fixture$0.50');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recharts-tooltip-wrapper')).toContainText('Total$2.00');

  await page.getByRole('button', { name: 'Tokens', exact: true }).click();
  await page.getByRole('button', { name: 'Runtime', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tokens by runtime' })).toBeVisible();
  // A runtime's display name, and the raw id where no agent runtime has it.
  await expect(page.getByRole('listitem').filter({ hasText: 'Claude Agent SDK' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^cursor$/ })).toBeVisible();

  await page.getByRole('button', { name: 'Weekly' }).click();
  await expect(page.getByRole('region', { name: 'Spend, this week' })).toContainText(
    '$2.00↓ 50 % vs this time last week',
  );
  const table = page.getByRole('table', { name: 'Usage by agent' });
  await expect(table.locator('tbody tr').first()).toContainText('Ada fixture$2.00100 %2M1$2.00');
  await expect(page.getByText('Last 12 weeks: 7M tokens', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Monthly' }).click();
  await expect(page.getByRole('region', { name: 'Spend, this month' })).toContainText(
    '$3.00↓ 25 % vs this time last month',
  );
  expect(queries.at(-1)!.get('bucket')).toBe('month');
});
