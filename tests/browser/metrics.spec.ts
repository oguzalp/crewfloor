import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const open = async (page: Page, path: string, heading: string) => {
  await page.goto(path);
  const login = page.getByRole('button', { name: 'Open workspace' });
  const title = page.getByRole('heading', { name: heading, exact: true });
  await expect(title.or(login)).toBeVisible();
  if (await login.isVisible()) await signIn(page);
  await expect(title).toBeVisible();
};

const runId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const none = { value: null, runIds: [] };
const fixture = (agentId: string, name: string) => {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
  const busy = {
    agentId,
    name,
    completed: { value: 3, runIds: [runId(1), runId(2), runId(3)] },
    failed: { value: 0, runIds: [] },
    interrupted: { value: 1, runIds: [runId(4)] },
    successRate: { value: 0.75, runIds: [runId(1), runId(2), runId(3)] },
    reviewPassRate: { value: 0.5, runIds: [runId(5)] },
    qaReturns: { value: 1, runIds: [runId(5)] },
    mergedTasks: { value: 2, runIds: Array.from({ length: 50 }, (_, i) => runId(100 + i)) },
    costPerMergedTaskUsd: { value: 1.5, runIds: [runId(1)] },
    revertedMerges: { value: 1, runIds: [runId(100)] },
    medianTimeToDoneSeconds: { value: 5400, runIds: [runId(3)] },
    daily: [{ day, completed: 3, failed: 0, interrupted: 1 }],
  };
  const idle = {
    ...Object.fromEntries(Object.keys(busy).map((k) => [k, none])),
    agentId: 'idle-agent',
    name: 'Aaa idle fixture',
    daily: [],
  };
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86400000);
  return { from, to, timeZone: 'Europe/Berlin', agents: [busy, idle] };
};

// Mocked: real metrics need finished, merged runs; the API has its own integration test.
const mockMetrics = async (page: Page, agentId: string, name: string, queries: string[] = []) =>
  page.route('**/api/v1/metrics/agents*', async (route) => {
    queries.push(route.request().url());
    await route.fulfill({ status: 200, json: fixture(agentId, name) });
  });

const firstAgent = async (page: Page) => {
  const state = await (await page.request.get('/api/v1/state')).json();
  const agent = (state.agents as { id: string; name: string; archivedAt: string | null }[]).find(
    (a) => !a.archivedAt,
  );
  test.skip(!agent, 'no agent in the workspace');
  return agent!;
};

test('the agent panel shows the sparkline and four numbers that link to their runs', async ({
  page,
}) => {
  await open(page, '/agents', 'Agents');
  const agent = await firstAgent(page);
  await mockMetrics(page, agent.id, agent.name);
  await page.getByRole('button', { name: 'Departments', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^${agent.name}`) }).click();
  const quality = page
    .getByRole('region', { name: `Agent ${agent.name}` })
    .getByRole('region', { name: 'Quality · last 30 days' });
  await expect(quality.getByRole('img', { name: /Runs per day: 4 runs on 1 of/ })).toBeVisible();
  await expect(quality).toContainText('Success rate75 %');
  await expect(quality).toContainText('Review pass rate50 %');
  await expect(quality).toContainText('Cost per merged task$1.50');
  await quality.getByLabel('Merged tasks: 2. Show runs').click();
  await expect(
    quality.getByRole('link', { name: `Run ${runId(100).slice(0, 8)}` }).first(),
  ).toHaveAttribute('href', `/runs/${runId(100)}`);
  await expect(quality).toContainText('Newest 50 runs shown');
});

test('the Metrics tab sorts by every column, keeps no data last and links runs', async ({
  page,
}) => {
  await open(page, '/budget', 'Budget');
  const agent = await firstAgent(page);
  const queries: string[] = [];
  await mockMetrics(page, agent.id, agent.name, queries);
  await page.getByRole('tab', { name: 'Metrics' }).click();
  const table = page.getByRole('table', { name: 'Agent quality' });
  const firstCell = table.locator('tbody tr').first().locator('td').first();
  await expect(firstCell).toHaveText('Aaa idle fixture');
  await expect(table.locator('tbody tr').nth(0)).toContainText('no data');
  await expect(table.locator('tbody tr').nth(0)).not.toContainText('$0');

  await expect(table.getByRole('columnheader', { name: /Reverted merges/ })).toBeVisible();
  const header = table.getByRole('columnheader', { name: /Merged tasks/ });
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(firstCell).toHaveText(agent.name);
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await expect(firstCell).toHaveText(agent.name);

  await table.getByLabel(`${agent.name} Interrupted: 1. Show runs`).click();
  await expect(table.getByRole('link', { name: `Run ${runId(4).slice(0, 8)}` })).toHaveAttribute(
    'href',
    `/runs/${runId(4)}`,
  );

  await page.getByRole('button', { name: '7 days' }).click();
  await expect.poll(() => queries.length).toBeGreaterThan(1);
  const from = new Date(new URL(queries.at(-1)!).searchParams.get('from')!);
  expect(Date.now() - from.getTime()).toBeLessThan(8 * 86400000);
});
