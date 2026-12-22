import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { choose } from './select';
import { signIn } from './sign-in';

// Checklist items from docs/CLASSIC_PARITY.md that no other spec covers (#44).
const fromEnvFile = (name: string) =>
  process.env[name] ||
  new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const runnerHeaders = { Authorization: `Bearer ${fromEnvFile('RUNNER_TOKEN')}` };

test.beforeEach(async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

async function fixtureProject(page: Page, name: string) {
  // A missing path makes any attached runner fail a run before a provider starts.
  const response = await page.request.post('/api/v1/projects', {
    data: { name, path: `${process.cwd()}/test-results/parity-${Date.now()}` },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

/** A finished run with a transcript, a tool step, a diff and a subagent, as a runner reports it. */
async function finishedRun(page: Page) {
  const project = await fixtureProject(page, 'Parity fixture');
  const run = await (
    await page.request.post('/api/v1/runs', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        projectId: project.id,
        provider: 'codex',
        prompt: 'Parity fixture; do not execute',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      },
    })
  ).json();
  const root = randomUUID();
  const events = [
    ['status', { status: 'running' }],
    ['session', { provider: 'codex', nativeId: root, root: true, title: 'Parity root session' }],
    [
      'session',
      { provider: 'codex', nativeId: randomUUID(), parentId: root, title: 'Parity subagent' },
    ],
    ['message', { text: 'Parity transcript line' }],
    ['tool', { name: 'parity_tool_step' }],
    ['artifact', { text: '+parity diff line' }],
    ['status', { status: 'completed', worktree: `${process.cwd()}/test-results/parity-wt` }],
  ] as const;
  const response = await page.request.post('/api/v1/runner/events', {
    headers: runnerHeaders,
    data: events.map(([type, data], sequence) => ({
      id: randomUUID(),
      runId: run.id,
      sourceId: randomUUID(),
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    })),
  });
  expect(response.ok()).toBe(true);
  return run;
}

test('run detail shows transcript, events and diff; retry and continue open the new run', async ({
  page,
}) => {
  const run = await finishedRun(page);
  await page.goto(`/runs/${run.id}`);
  await expect(page.getByText('Parity transcript line')).toBeVisible();
  await expect(page.getByText('parity_tool_step', { exact: true })).toBeVisible();
  await expect(page.getByText('+parity diff line')).toBeVisible();

  await page.getByRole('button', { name: 'Retry in a new worktree' }).click();
  await expect(page.getByRole('status')).toContainText('Fresh retry queued');
  await expect(page).not.toHaveURL(new RegExp(`/runs/${run.id}$`));

  await page.goto(`/runs/${run.id}`);
  await page.getByLabel('Continue this session').fill('Parity fixture; do not execute');
  await page.getByRole('button', { name: 'Continue in this worktree' }).click();
  await expect(page.getByRole('status')).toContainText('Continuation queued');
  await expect(page).not.toHaveURL(new RegExp(`/runs/${run.id}$`));

  await page.goto('/agents');
  await page.getByRole('button', { name: 'Expand Parity root session' }).first().click();
  await expect(page.getByText('Parity subagent').first()).toBeVisible();
});

test('create, pause and delete a schedule on Calendar', async ({ page }) => {
  const project = await fixtureProject(page, 'Schedule parity fixture');
  await page.goto('/calendar');
  await page.getByRole('button', { name: 'New schedule' }).click();
  const dialog = page.getByRole('dialog');
  const name = `Parity schedule ${Date.now()}`;
  await dialog.getByLabel('Schedule name').fill(name);
  await choose(dialog.getByRole('combobox', { name: 'Project', exact: true }), project.id);
  await dialog.getByLabel('What should the agent do?').fill('Parity fixture; do not execute');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const row = page.locator('.schedule-row', { hasText: name });
  await row.getByRole('button', { name: 'Pause' }).click();
  await expect(row).toContainText('Paused / finished');
  await row.getByRole('button', { name: `Delete ${name}` }).click();
  await expect(row).toBeHidden();
});

test('add a project, queue Codex discovery and Claude hooks, then lock the workspace', async ({
  page,
}) => {
  await page.goto('/settings/projects');
  await page.getByRole('button', { name: 'Add project' }).click();
  const dialog = page.getByRole('dialog');
  const name = `Parity project ${Date.now()}`;
  await dialog.getByRole('tab', { name: 'Existing folder' }).click();
  await dialog.getByLabel('Project name').fill(name);
  await dialog.getByLabel('Absolute path').fill(`${process.cwd()}/test-results/${name}`);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByLabel('Search projects by name or path…').fill(name);
  await page.getByRole('button', { name: `Settings for ${name}` }).click();
  const settings = page.getByRole('dialog', { name });
  await settings.getByRole('button', { name: 'Discover Codex history' }).click();
  // The open dialog hides the rest of the page from the accessibility tree, toast included.
  await expect(page.getByText('Codex history discovery queued')).toBeVisible();
  await settings.getByRole('button', { name: 'Connect Claude hooks' }).click();
  await page.getByRole('button', { name: 'Enable project observation' }).click();
  await expect(page.getByRole('status')).toContainText('Project hook setup queued');

  await page.goto('/settings/storage');
  await page.getByRole('button', { name: 'Lock workspace' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
});
