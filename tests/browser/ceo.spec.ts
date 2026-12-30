import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const suffix = Date.now().toString(36);
const role = `Ceo e2e ${suffix}`;
let projectId = '';

test.beforeEach(async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
  if (projectId) return;
  const project = await page.request.post('/api/v1/projects', {
    data: { name: `CEO project ${suffix}`, path: `${process.cwd()}/test-results/ceo-${suffix}` },
  });
  projectId = (await project.json()).id;
  await page.request.post('/api/v1/agents', {
    data: { name: `Ceo${suffix}`, role, runtime: 'codex' },
  });
});

const settings = (page: Page, autoConfirmPlans: boolean, planTaskLimit = 5) =>
  page.request.patch(`/api/v1/projects/${projectId}`, {
    data: { autoConfirmPlans, planTaskLimit },
  });

/**
 * A CEO plan comes from a CEO run's `propose_plan` call, which needs a dispatched run's token, so
 * the fixture stores it through the same API function (in tsx, like the API). The briefs keep
 * teardown's fixture marker.
 */
function seedPlan(message: string, count: number) {
  const tasks = Array.from({ length: count }, (_, i) => ({
    title: `${message} task ${i + 1}`,
    brief: 'CEO e2e fixture; do not execute',
    agentOrRole: role,
  }));
  const plan = { runId: null, source: 'ceo', projectId, message, summary: '', tasks };
  return store(plan);
}

function store(plan: object) {
  const out = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'tests/fixtures/seed-ceo-plan.ts', JSON.stringify(plan)],
    { encoding: 'utf8' },
  );
  return JSON.parse(out) as { status: string };
}

const openCard = async (page: Page, message: string) => {
  await page.getByRole('tab', { name: 'CEO' }).click();
  return page.getByRole('article', { name: message });
};

test('a plan waits for the confirm card; edit, remove, create, then undo', async ({ page }) => {
  await settings(page, false);
  const message = `Confirm ${suffix}`;
  seedPlan(message, 2);
  const card = await openCard(page, message);
  await expect(card).toContainText(`project "CEO project ${suffix}" asks before creating plans`);
  await card.getByLabel('Task 1 title').fill(`${message} edited`);
  await card.getByRole('button', { name: 'Remove task 2' }).click();
  await card.getByRole('button', { name: 'Create 1 task', exact: true }).click();
  await expect(card.getByText('Created', { exact: true })).toBeVisible();
  const state = await (await page.request.get('/api/v1/state')).json();
  expect(state.tasks.map((t: { title: string }) => t.title)).toContain(`${message} edited`);
  expect(state.tasks.map((t: { title: string }) => t.title)).not.toContain(`${message} task 2`);
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect(card.getByRole('status')).toHaveText('Cancelled 1.');
  await expect(card.getByText('Undone', { exact: true })).toBeVisible();
});

test('an allowed plan within the limit is created automatically and can be undone', async ({
  page,
}) => {
  await settings(page, true, 2);
  const message = `Auto ${suffix}`;
  const plan = seedPlan(message, 2);
  expect(plan.status).toBe('confirmed');
  const card = await openCard(page, message);
  await expect(card.getByText('Created automatically')).toBeVisible();
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect(card.getByRole('status')).toHaveText('Cancelled 2.');
});

test('a plan over the limit falls back to the card with the reason; Dismiss', async ({ page }) => {
  await settings(page, true, 1);
  const message = `Over ${suffix}`;
  seedPlan(message, 2);
  const card = await openCard(page, message);
  await expect(card).toContainText('plan has 2 tasks, limit 1');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await expect(card.getByText('Dismissed', { exact: true })).toBeVisible();
});

test('#156: a goal plan shows its tasks, takes a workflow and starts the batch', async ({
  page,
}) => {
  const api = async (url: string, data: object) => {
    const response = await page.request.post(`/api/v1${url}`, { data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  // Nobody has the role, so a started task waits instead of running.
  const step = {
    name: 'Develop',
    targetKind: 'role',
    target: `Nobody ${suffix}`,
    promptTemplate: 'CEO goal fixture; do not execute',
    transition: { on_complete: { end: true } },
  };
  const names = [`Goal wf A ${suffix}`, `Goal wf B ${suffix}`];
  for (const name of names) {
    const { id } = await api('/workflows', { name, projectId, steps: [step] });
    await api(`/workflows/${id}/enable`, {});
  }
  const goal = await api('/goals', { title: `CEO goal ${suffix}`, projectId });
  await api('/tasks', { title: `Goal work ${suffix}`, description: '', goalId: goal.id });

  const message = `Finish the goal ${suffix}`;
  const plan = { runId: null, projectId, message, summary: '' };
  store({ ...plan, goal: { goalId: goal.id, workflowId: null, maxParallel: 2 } });
  const card = await openCard(page, message);
  await expect(card).toContainText('a goal run always asks first');
  const run = card.getByRole('button', { name: 'Run goal' });
  await expect(run).toBeDisabled();
  await choose(card.getByLabel('Workflow', { exact: true }), { label: names[1] });
  await expect(card.getByRole('list', { name: 'Start order' })).toHaveText(`Goal work ${suffix}`);
  await run.click();
  await expect(card.getByText('Goal run started', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect(card.getByRole('status')).toContainText('Batch cancelled.');
});

test('Send asks for text, then hands the message to the CEO and waits for its plan', async ({
  page,
}) => {
  // Intercepted: a real CEO run would call a paid provider.
  const bodies: unknown[] = [];
  await page.route('**/api/v1/ceo/messages', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { runId: randomUUID() } });
  });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Write a task first')).toBeVisible();
  await page.getByLabel('Task for the agent').fill('Ship dark mode');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'CEO' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('CEO is thinking…')).toBeVisible();
  expect(bodies[0]).toMatchObject({ message: 'Ship dark mode' });
  await expect(page.getByLabel('Task for the agent')).toHaveValue('');
});

test('project settings save auto-confirm and the plan task limit', async ({ page }) => {
  await settings(page, false, 5);
  await page.goto('/settings/projects');
  const name = `CEO project ${suffix}`;
  await page.getByLabel('Search projects by name or path…').fill(name);
  // Anywhere on the row opens the project's settings (#189).
  await page.getByRole('row', { name }).locator('code').click();
  const auto = page.getByLabel(`Create CEO plans without asking for ${name}`);
  // Controlled by the saved project: it turns checked once the PATCH and refresh return.
  await auto.click();
  await expect(page.getByText('Plan setting saved')).toBeVisible();
  await expect(auto).toBeChecked();
  await page.getByLabel(`Plan task limit for ${name}`).fill('7');
  await page.getByLabel(`Plan task limit for ${name}`).blur();
  await expect
    .poll(async () => {
      const state = await (await page.request.get('/api/v1/state')).json();
      const p = state.projects.find((x: { id: string }) => x.id === projectId);
      return [p.autoConfirmPlans, p.planTaskLimit];
    })
    .toEqual([true, 7]); // #28: the setup command saves on blur, and an empty field clears it.
  const setup = page.getByLabel(`Setup command for ${name}`);
  const saved = async () => {
    const state = await (await page.request.get('/api/v1/state')).json();
    return state.projects.find((x: { id: string }) => x.id === projectId).setupCommand;
  };
  await setup.fill('pnpm install && pnpm build');
  await setup.blur();
  await expect.poll(saved).toBe('pnpm install && pnpm build');
  await setup.fill('');
  await setup.blur();
  await expect.poll(saved).toBeNull();
});

test('a plan of a chat waits under the reply and in Approvals, with an agent to choose', async ({
  page,
}) => {
  await settings(page, false);
  const post = async (url: string, data: object) => {
    const response = await page.request.post(`/api/v1${url}`, {
      data,
      headers: { 'Idempotency-Key': randomUUID() },
    });
    expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  const { conversation, run } = await post('/conversations', {
    agentId: (await (await page.request.get('/api/v1/agents')).json()).find(
      (a: { name: string }) => a.name === `Ceo${suffix}`,
    ).id,
    projectId,
    prompt: `Report ${suffix}`,
  });
  const task = {
    title: `Chat plan ${suffix}`,
    brief: 'CEO e2e fixture; do not execute',
    agentOrRole: `Nobody at all ${suffix}`,
  };
  store({
    runId: run.id,
    source: 'ceo',
    projectId,
    message: `Report ${suffix}`,
    summary: '',
    tasks: [task],
  });
  await page.goto(`/chat/${conversation.id}?approvals=1`);
  const approvals = page.getByRole('tabpanel', { name: /Approvals/ });
  await expect(approvals.getByRole('article', { name: `Report ${suffix}` })).toBeVisible();
  const card = page
    .getByRole('region', { name: 'Conversation' })
    .getByRole('article', { name: `Report ${suffix}` });
  const create = card.getByRole('button', { name: 'Create 1 task', exact: true });
  await expect(create).toBeDisabled();
  await choose(card.getByLabel('Task 1 agent'), { label: `Ceo${suffix} · ${role}` });
  await create.click();
  await expect(card.getByText('Created', { exact: true })).toBeVisible();
  await expect(approvals.getByRole('article', { name: `Report ${suffix}` })).toHaveCount(0);
  await card.getByRole('button', { name: 'Undo' }).click();
});
