import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

const env = readFileSync('.env', 'utf8');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

/** Stores what a CEO run would send with propose_plan (see ceo.spec.ts). */
const seed = (plan: object) =>
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'tests/fixtures/seed-ceo-plan.ts', JSON.stringify(plan)],
    { encoding: 'utf8' },
  );

test('the CEO asks about a new project, then hires and plans on one card (#158)', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const goal = `CEO e2e fixture; do not execute ${suffix}`;
  const headers = { Authorization: `Bearer ${runnerToken}` };
  await page.goto('/settings/projects');
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Add project' })).toBeVisible({ timeout: 60000 });
  const connection = await page.request.post('/api/v1/connections', {
    data: { name: `Start e2e ${suffix}`, kind: 'openrouter_key', credentialRef: 'E2E_START_KEY' },
  });
  expect(connection.ok(), await connection.text()).toBeTruthy();
  await page.request.post('/api/v1/runner/heartbeat', {
    headers,
    data: {
      protocolVersion: 1,
      providers: {},
      activeRunIds: [],
      connections: {},
      projectRoots: ['/srv/work'],
    },
  });
  await page.getByRole('button', { name: 'Add project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a project' });
  await dialog.getByLabel('Project name').fill(`Start ${suffix}`);
  await dialog.getByLabel('What do you want to achieve?').fill(goal);
  const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/projects/new'));
  await dialog.getByRole('button', { name: 'Create project' }).click();
  const projectId = (await (await created).json()).id;
  // Creating with a goal opens the CEO tab.
  await expect(page.getByRole('tab', { name: 'CEO' })).toHaveAttribute('aria-selected', 'true');

  const commands = await (await page.request.get('/api/v1/runner/commands', { headers })).json();
  const command = commands.find(
    (c: any) => c.type === 'project.create' && c.payload.projectId === projectId,
  );
  await page.request.post(`/api/v1/runner/projects/${projectId}/folder`, {
    headers,
    data: { commandId: command.id, error: null },
  });
  await expect(page.getByText('CEO is thinking…')).toBeVisible({ timeout: 15000 });
  const state = await (await page.request.get('/api/v1/state')).json();
  const goalId = state.goals.find((g: any) => g.projectId === projectId).id;
  const run = state.runs.find((r: any) => r.projectId === projectId);
  expect(run.input.ceoGoalId).toBe(goalId);

  const common = { projectId, goalId, message: goal, summary: '' };
  seed({
    ...common,
    runId: run.id,
    questions: [
      { question: 'Who should read it?', options: ['Salesforce admins', 'Developers'] },
      { question: 'How often will you publish?', options: [] },
    ],
  });
  const card = page.getByRole('article', { name: goal });
  await page.reload();
  await page.getByRole('tab', { name: 'CEO' }).click();
  await card.getByRole('button', { name: 'Developers' }).click();
  await expect(card.getByLabel('Answer 1')).toHaveValue('Developers');
  await card.getByRole('button', { name: 'Send answers' }).click();
  await expect(card.getByText('Answered', { exact: true })).toBeVisible();
  await expect(card).toContainText('The CEO decides');

  seed({
    ...common,
    runId: null,
    source: 'ceo',
    hires: [{ key: 'hire-1', template: 'content-writer', name: `Mina ${suffix}` }],
    tasks: [{ title: `Outline ${suffix}`, brief: goal, agentOrRole: 'hire-1' }],
  });
  await page.reload();
  await page.getByRole('tab', { name: 'CEO' }).click();
  const plan = card.first();
  await expect(plan).toContainText(`For Mina ${suffix} (new)`);
  await expect(plan.getByRole('button', { name: `Do not hire Mina ${suffix}` })).toBeDisabled();
  await plan.getByLabel('Name of the new Content writer').fill(`Nora ${suffix}`);
  await plan.getByRole('button', { name: 'Hire 1 agent and create 1 task' }).click();
  await expect(plan.getByText('Created', { exact: true })).toBeVisible();
  await expect(plan).toContainText(`Nora ${suffix} · hired, Content writer`);
  const after = await (await page.request.get('/api/v1/state')).json();
  expect(after.agents.some((a: any) => a.name === `Nora ${suffix}`)).toBe(true);
  expect(after.tasks.find((t: any) => t.title === `Outline ${suffix}`).goalId).toBe(goalId);
  // Leaves no queued run behind for the next spec.
  for (const r of after.runs.filter((x: any) => x.projectId === projectId))
    await page.request.post(`/api/v1/runs/${r.id}/cancel`, { data: {} });
});
