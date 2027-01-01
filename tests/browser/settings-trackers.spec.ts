import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

type Items = Record<string, { id: string; name: string; extra?: object }[]>;
const named = (...ids: string[]) => ids.map((id) => ({ id, name: id }));

/** Discovery and preview need a runner and a real tracker, so only those two replies are canned. */
async function fakeRunner(page: Page, items: Items, previews: unknown[]) {
  await page.route('**/api/v1/task-sources/discover', async (route) => {
    const { what } = route.request().postDataJSON();
    await route.fulfill({ json: { items: items[what] ?? [], truncated: false } });
  });
  await page.route('**/api/v1/task-sources/preview', async (route) => {
    previews.push(route.request().postDataJSON().config);
    const task = { externalId: '1', url: 'https://example.com/1', title: 'First match' };
    await route.fulfill({ json: { tasks: [{ ...task, status: 'new' }], truncated: false } });
  });
}

/** Opens Settings › Trackers with a fresh connection and walks to the source step. */
async function start(page: Page, tracker: string, kind: string) {
  const suffix = `${kind} ${Date.now().toString(36).toUpperCase()}`;
  await page.goto('/settings/trackers');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Trackers', exact: true })).toBeVisible();
  const connection = await page.request.post('/api/v1/connections', {
    data: {
      name: `E2E ${suffix}`,
      kind,
      credentialRef: `CREWFLOOR_E2E_MISSING_${suffix.replace(/\W/g, '_').toUpperCase()}`,
    },
  });
  expect(connection.ok(), await connection.text()).toBeTruthy();
  await page.reload();
  await page.getByRole('button', { name: 'Add tracker' }).click();
  const dialog = page.getByRole('dialog');
  await choose(dialog.getByLabel('Tracker'), { label: tracker });
  const name = `Source ${suffix}`;
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await choose(dialog.getByLabel('Connection'), { label: `E2E ${suffix}` });
  const next = () => dialog.getByRole('button', { name: 'Next' }).click();
  const row = page.getByTestId('tracker-row').filter({ hasText: name });
  return { dialog, name, next, row };
}

async function saveAfterPreview(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('First match')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

const savedRow = async (page: Page, name: string) => {
  const rows = await (await page.request.get('/api/v1/task-sources')).json();
  return rows.find((x: { name: string }) => x.name === name);
};
const saved = async (page: Page, name: string) => (await savedRow(page, name)).config;

test('add a GitHub source, then edit it in the same wizard', async ({ page }) => {
  const previews: unknown[] = [];
  const items = {
    repos: named('octo/hello'),
    labels: named('agent', 'doing'),
    milestones: [{ id: '3', name: 'v1' }],
  };
  await fakeRunner(page, items, previews);
  const { dialog, name, next, row } = await start(page, 'GitHub', 'github_token');
  await next();
  await choose(dialog.getByLabel('Repository'), 'octo/hello');
  await next();
  await next();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Pick a label or a milestone, or import every open issue.',
  );
  await dialog.getByLabel('agent').check();
  await expect(dialog.getByRole('alert')).toBeHidden();
  await next();
  // The repository's own label where it has one, else one GitHub creates on first use.
  await expect(dialog.getByLabel('In progress label')).toHaveAttribute('data-value', 'doing');
  await expect(dialog.getByLabel('Review label')).toContainText('in review (new label)');
  await next();
  await saveAfterPreview(page);
  await expect(row).toContainText('octo/hello');
  // The preview was asked with exactly what was saved.
  expect(await saved(page, name)).toEqual(previews.at(-1));

  await row.getByRole('button', { name: 'Edit' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill(`${name} edited`);
  await dialog.getByLabel('Sync every (minutes)').fill('15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText(`${name} edited`);
  expect((await savedRow(page, `${name} edited`)).syncIntervalMinutes).toBe(15);

  const requested = page.waitForResponse((r) => r.url().endsWith('/sync-now'));
  await row.getByRole('button', { name: 'Sync now' }).click();
  expect((await requested).status()).toBe(202);
});

test('import every open issue of a GitHub repository', async ({ page }) => {
  const previews: unknown[] = [];
  // This repository has GitHub's own issue statuses, so only blocked needs a label.
  const items = {
    repos: named('octo/hello'),
    labels: named('bug', 'blocked'),
    states: named('In progress', 'In review'),
  };
  await fakeRunner(page, items, previews);
  const { dialog, name, next } = await start(page, 'GitHub', 'github_token');
  await next();
  await choose(dialog.getByLabel('Repository'), 'octo/hello');
  await next();
  await choose(dialog.getByLabel('Issues to import'), 'every_issue');
  await expect(dialog.getByLabel('bug')).toBeHidden();
  await next();
  await expect(dialog.getByLabel('Blocked label')).toHaveAttribute('data-value', 'blocked');
  await expect(dialog.getByLabel('Review label')).toContainText("GitHub's own status");
  await next();
  await saveAfterPreview(page);
  expect(await saved(page, name)).toEqual({
    owner: 'octo',
    repo: 'hello',
    match: 'every_issue',
    labels: [],
    milestone: null,
    statusLabels: { blocked: 'blocked' },
  });
});

test('add a Linear source with states pre-filled from their types', async ({ page }) => {
  const state = (id: string) => ({ id, name: id, extra: { type: 'started' } });
  const projectId = '7f9c2b1e-1111-4222-8333-944455556666';
  const items = {
    teams: [{ id: 'ENG', name: 'Engineering' }],
    projects: [{ id: projectId, name: 'Launch' }],
    labels: named('agent', 'agent'),
    states: [state('Doing'), state('In Review')],
  };
  await fakeRunner(page, items, []);
  const { dialog, name, next } = await start(page, 'Linear', 'linear_key');
  await next();
  await choose(dialog.getByLabel('Team'), 'ENG');
  await choose(dialog.getByLabel('Project'), projectId);
  await next();
  await dialog
    .getByRole('group', { name: /^Labels \(optional/ })
    .getByLabel('agent')
    .check();
  await next();
  await expect(dialog.getByLabel('Review state')).toHaveAttribute('data-value', 'In Review');
  await next();
  await saveAfterPreview(page);
  expect(await saved(page, name)).toEqual({
    teamKey: 'ENG',
    projectId,
    labels: ['agent'],
    excludeLabels: [],
    excludeStates: [],
    statusStates: { in_progress: 'Doing', review: 'In Review' },
  });
});

test('add a Jira source; an invalid site is refused by the API', async ({ page }) => {
  const items = {
    projects: [{ id: 'ENG', name: 'Engineering' }],
    statuses: [{ id: 'In Review', name: 'In Review', extra: { type: 'indeterminate' } }],
  };
  await fakeRunner(page, items, []);
  const { dialog, next, row } = await start(page, 'Jira', 'jira_token');
  await dialog.getByLabel('Jira site').fill('example.atlassian.net');
  await dialog.getByLabel('Account email').fill('dev@example.com');
  await next();
  await choose(dialog.getByLabel('Project'), 'ENG');
  await next();
  await next();
  await expect(dialog.getByLabel('In Review')).toContainText('Default (In progress)');
  await choose(dialog.getByLabel('In Review'), 'review');
  await next();
  await saveAfterPreview(page);
  await expect(row).toContainText('example.atlassian.net · ENG');

  await row.getByRole('button', { name: 'Edit' }).click();
  await dialog.getByLabel('Jira site').fill('nope.example.com');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Use a Jira site');
});

test('add an Asana source', async ({ page }) => {
  const items = {
    projects: [{ id: '1200000000000001', name: 'Launch' }],
    sections: named('Doing'),
    tags: named('agent'),
  };
  await fakeRunner(page, items, []);
  const { dialog, next, row } = await start(page, 'Asana', 'asana_token');
  await next();
  await choose(dialog.getByLabel('Project'), '1200000000000001');
  await next();
  await choose(dialog.getByLabel('Tag'), 'agent');
  await next();
  await choose(dialog.getByLabel('Doing'), 'in_progress');
  await next();
  await saveAfterPreview(page);
  await expect(row).toContainText('project 1200000000000001 · #agent');
});

test('add a Notion source; an offline runner is reported with a retry', async ({ page }) => {
  const items = {
    databases: [{ id: 'a8aec433-84f4-47ed-8439-0e8e42c2e089', name: 'Backlog' }],
    properties: [
      { id: 'Status', name: 'Status', extra: { type: 'status', options: ['Done'] } },
      { id: 'Owner', name: 'Owner', extra: { type: 'select', options: ['Agents'] } },
    ],
  };
  await fakeRunner(page, items, []);
  // Offline until "Try again": the dev server runs effects twice, so one failure is not enough.
  let offline = true;
  await page.route('**/api/v1/task-sources/discover', (route) =>
    offline
      ? route.fulfill({ status: 503, json: { error: 'The runner is offline' } })
      : route.fallback(),
  );
  const { dialog, next, row } = await start(page, 'Notion', 'notion_token');
  await next();
  await expect(dialog.getByRole('alert')).toContainText('The runner is offline');
  offline = false;
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await choose(dialog.getByLabel('Database'), 'a8aec43384f447ed84390e8e42c2e089');
  await next();
  await choose(dialog.getByLabel('Filter property'), 'Owner');
  await choose(dialog.getByLabel('Filter value'), 'Agents');
  await next();
  await choose(dialog.getByLabel('Done'), 'done');
  await next();
  await saveAfterPreview(page);
  await expect(row).toContainText('database a8aec43384f447ed84390e8e42c2e089 · Owner = Agents');
});
