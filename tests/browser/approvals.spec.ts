import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const runnerToken =
  process.env.RUNNER_TOKEN ||
  /^RUNNER_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const runnerHeaders = { Authorization: `Bearer ${runnerToken}` };

async function fixtureApproval(
  page: import('@playwright/test').Page,
  toolName: string,
  { agentId, data = {} }: { agentId?: string; data?: Record<string, unknown> } = {},
) {
  const projectResponse = await page.request.post('/api/v1/projects', {
    data: {
      name: 'Approvals fixture',
      path: `${process.cwd()}/test-results/approvals-${Date.now()}-${toolName}`,
    },
  });
  const project = await projectResponse.json();
  const runResponse = await page.request.post('/api/v1/runs', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: {
      projectId: project.id,
      provider: 'codex',
      agentId,
      prompt: 'Approvals fixture; do not execute',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
    },
  });
  const run = await runResponse.json();
  const response = await page.request.post('/api/v1/runner/events', {
    headers: runnerHeaders,
    data: [
      {
        id: randomUUID(),
        runId: run.id,
        sourceId: randomUUID(),
        sequence: 0,
        type: 'approval',
        data: { toolName, approvalId: randomUUID(), ...data },
        at: new Date().toISOString(),
      },
    ],
  });
  expect(response.ok()).toBe(true);
  return run;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

test('bell count matches pending approvals, and Approve/Reject send allow/deny', async ({
  page,
}) => {
  const approve = await fixtureApproval(page, 'Bash');
  const reject = await fixtureApproval(page, 'Edit');
  await page.reload();

  const bell = page.getByRole('button', { name: 'Open approvals' });
  await expect(bell).toBeVisible();
  await bell.click();

  const approveCard = page.locator('li', { hasText: approve.id.slice(0, 8) });
  const rejectCard = page.locator('li', { hasText: reject.id.slice(0, 8) });
  await expect(approveCard).toBeVisible();
  await expect(rejectCard).toBeVisible();

  await approveCard.getByRole('button', { name: 'Approve' }).click();
  // Wait for each decision to actually land before reloading, so the reload can't abort it.
  await expect(approveCard).toHaveCount(0);
  await rejectCard.getByRole('button', { name: 'Reject' }).click();
  await expect(rejectCard).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();
  // Wait for real data (the empty state or a card), not the boot screen, before asserting absence.
  await expect(
    page
      .getByText('No pending approvals')
      .or(page.locator('li', { hasText: 'Run ' }))
      .first(),
  ).toBeVisible();
  await expect(page.locator('li', { hasText: approve.id.slice(0, 8) })).toHaveCount(0);
  await expect(page.locator('li', { hasText: reject.id.slice(0, 8) })).toHaveCount(0);

  const state = await (await page.request.get('/api/v1/state')).json();
  const pendingIds = state.approvals.map((a: { runId: string }) => a.runId);
  expect(pendingIds).not.toContain(approve.id);
  expect(pendingIds).not.toContain(reject.id);
});

async function fixtureAgent(page: import('@playwright/test').Page) {
  const name = 'Gate ' + Date.now().toString(36).slice(-6);
  const permissions = { read: 'allow', write: 'ask', bash: 'ask', push: 'ask', merge: 'ask' };
  const response = await page.request.post('/api/v1/agents', {
    data: { name, runtime: 'codex', permissions: { ...permissions, external: 'deny' } },
  });
  expect(response.ok()).toBe(true);
  return { ...(await response.json()), name } as { id: string; name: string };
}

const bashCheck = { input: { command: 'pnpm test --filter web' } };

async function bashRadio(page: import('@playwright/test').Page, agent: string, level: string) {
  await page.goto('/agents');
  await page.getByRole('button', { name: 'Departments', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^${agent}`) }).click();
  // Since #120 a card opens the agent panel; its Edit opens the editor.
  await page
    .getByRole('region', { name: `Agent ${agent}` })
    .getByRole('button', { name: 'Edit' })
    .click();
  const radio = page
    .getByRole('dialog')
    .getByRole('group', { name: 'Run commands' })
    .getByRole('radio', { name: level });
  await expect(radio).toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
}

test('a permission card names the agent, previews the command and logs the decision', async ({
  page,
}) => {
  const agent = await fixtureAgent(page);
  const run = await fixtureApproval(page, 'Bash', { agentId: agent.id, data: bashCheck });
  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();

  const card = page.locator('li', { hasText: run.id.slice(0, 8) });
  await expect(card).toContainText(agent.name);
  await expect(card).toContainText('Run commands');
  await expect(card.locator('pre').first()).toHaveText('pnpm test --filter web');

  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText('Approved: Bash').first()).toBeVisible();
});

test('always allow asks first; cancel keeps the rule, confirm writes it', async ({ page }) => {
  const agent = await fixtureAgent(page);
  const run = await fixtureApproval(page, 'Bash', { agentId: agent.id, data: bashCheck });
  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();
  const card = page.locator('li', { hasText: run.id.slice(0, 8) });
  const always = card.getByRole('button', { name: `Always allow Run commands for ${agent.name}` });

  await always.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toBeVisible();
  await bashRadio(page, agent.name, 'Ask');

  await page.getByRole('button', { name: 'Open approvals' }).click();
  await always.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Always allow' }).click();
  await expect(card).toHaveCount(0);
  await bashRadio(page, agent.name, 'Allow');
});

test('keyboard: R rejects the focused card', async ({ page }) => {
  const run = await fixtureApproval(page, 'Bash', { data: bashCheck });
  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();
  const card = page.locator('li', { hasText: run.id.slice(0, 8) });
  // A run without an agent never offers always allow.
  await expect(card.getByRole('button', { name: /Always allow/ })).toHaveCount(0);
  await card.focus();
  await page.keyboard.press('r');
  await expect(card).toHaveCount(0);
  const state = await (await page.request.get('/api/v1/state')).json();
  expect(state.approvals.map((a: { runId: string }) => a.runId)).not.toContain(run.id);
});

test('cancels a run from /runs/<id>', async ({ page }) => {
  const run = await fixtureApproval(page, 'Write');
  await page.goto(`/runs/${run.id}`);
  await expect(page.getByText('Approvals fixture; do not execute').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review approvals' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.getByRole('status')).toContainText('Cancellation requested');
  // A waiting_approval run is cancelled through a runner command. An attached host runner may
  // take that command at once, so accept either the pending command or a terminal status.
  await expect
    .poll(async () => {
      const commands = await (
        await page.request.get('/api/v1/runner/commands', { headers: runnerHeaders })
      ).json();
      if (commands.some((c: any) => c.type === 'cancel' && c.runId === run.id)) return true;
      const detail = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
      return ['cancelled', 'failed', 'interrupted'].includes(detail.run.status);
    })
    .toBe(true);
});
