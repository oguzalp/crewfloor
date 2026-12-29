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
const fixture = (agentId: string, name: string, bucket: string | null) => {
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
  const team = {
    buckets: [day],
    series: [{ completed: 3, failed: 0, interrupted: 1 }],
    successRate: 0.75,
    previousSuccessRate: 0.5,
    mergedTasks: 2,
    revertedMerges: null,
    medianTimeToDoneSeconds: 5400,
  };
  return {
    from,
    to,
    timeZone: 'Europe/Berlin',
    agents: [busy, idle],
    ...(bucket && { team: { bucket, ...team } }),
  };
};

// Mocked: real metrics need finished, merged runs; the API has its own integration test.
const mockMetrics = async (page: Page, agentId: string, name: string, queries: string[] = []) =>
  page.route('**/api/v1/metrics/agents*', async (route) => {
    queries.push(route.request().url());
    const bucket = new URL(route.request().url()).searchParams.get('bucket');
    await route.fulfill({ status: 200, json: fixture(agentId, name, bucket) });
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

test('the Quality tab charts results, sorts agents, keeps no data last and links runs', async ({
  page,
}) => {
  await open(page, '/budget', 'Budget');
  const agent = await firstAgent(page);
  const queries: string[] = [];
  await mockMetrics(page, agent.id, agent.name, queries);
  await page.getByRole('tab', { name: 'Quality' }).click();
  await expect(page.getByRole('region', { name: 'Success rate, today' })).toContainText(
    '75 %↑ 25 points vs this time yesterday',
  );
  await expect(page.getByRole('region', { name: 'Merged tasks' })).toContainText(
    '2not yet checked for reverts',
  );
  await expect(page.getByRole('application')).toHaveAccessibleName(
    'Runs by result, last 30 days: 3 completed, 0 failed, 1 interrupted',
  );

  const table = page.getByRole('table', { name: 'Agent quality' });
  const rows = table.locator('tbody > tr');
  await expect(table.getByRole('columnheader', { name: /Success rate/ })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await expect(rows.first()).toContainText(agent.name);
  const header = table.getByRole('columnheader', { name: /Merged tasks/ });
  for (const direction of ['descending', 'ascending']) {
    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', direction);
    await expect(rows.last()).toContainText('Aaa idle fixture');
    await expect(rows.last()).toContainText('no data');
    await expect(rows.last()).not.toContainText('$0');
  }

  // The less used numbers open per agent and still link their runs.
  await rows.first().getByText(agent.name, { exact: true }).click();
  await expect(rows.first()).toContainText('Reverted merges');
  await table.getByLabel(`${agent.name} Interrupted: 1. Show runs`).click();
  await expect(table.getByRole('link', { name: `Run ${runId(4).slice(0, 8)}` })).toHaveAttribute(
    'href',
    `/runs/${runId(4)}`,
  );

  await page.getByRole('button', { name: 'Weekly' }).click();
  await expect(page.getByRole('region', { name: 'Success rate, this week' })).toBeVisible();
  // One question for the running week, one for the chart's twelve.
  const last = queries.slice(-2).map((q) => new URL(q).searchParams);
  expect(last.map((q) => q.get('bucket'))).toEqual(['week', 'week']);
  expect(last.map((q) => q.get('count')).sort()).toEqual(['1', null]);
});
