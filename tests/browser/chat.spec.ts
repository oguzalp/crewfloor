import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { choose } from './select';
import { signIn } from './sign-in';

const env = (name: string) =>
  process.env[name] ||
  new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const suffix = Date.now().toString(36);

/** Plays the runner's part: posts provider events for a run, as the host runner would. */
async function runnerEvents(page: Page, runId: string, events: [string, object][]) {
  const response = await page.request.post('/api/v1/runner/events', {
    headers: { Authorization: `Bearer ${env('RUNNER_TOKEN')}` },
    data: events.map(([type, data], sequence) => ({
      id: randomUUID(),
      runId,
      sourceId: randomUUID(),
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    })),
  });
  expect(response.ok()).toBe(true);
}

const turns = async (page: Page, conversationId: string) =>
  (await (await page.request.get(`/api/v1/conversations/${conversationId}`)).json()).turns;

test.beforeEach(async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

test('chat: new conversation, model and Think change, inline approval, Stop', async ({ page }) => {
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: `Chat ${suffix}`, path: `${process.cwd()}/test-results/chat-${suffix}` },
    })
  ).json();
  const agentName = `Chat${suffix}`.slice(0, 16);
  const agent = await (
    await page.request.post('/api/v1/agents', { data: { name: agentName, runtime: 'codex' } })
  ).json();

  await page.goto(`/chat?agent=${agent.id}`);
  const composer = page.getByRole('form', { name: 'Composer' });
  await choose(composer.getByLabel('Project'), project.id);
  await composer.getByRole('radio', { name: 'Low' }).click();
  await composer.getByLabel('Message').fill('First chat fixture; do not execute');
  await composer.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  const conversationId = page.url().split('/').at(-1)!;
  await expect(page.getByText('First chat fixture; do not execute').first()).toBeVisible();
  await expect(page.getByText(/Waiting for a free slot\. \d+ runs? ahead\./)).toBeVisible();
  // While the reply is under way a message waits for it (#224) and can be taken back.
  await composer.getByLabel('Message').fill('Too early');
  await composer.getByRole('button', { name: 'Send after this reply' }).click();
  const waiting = page.getByRole('group', { name: 'Waiting message' });
  await expect(waiting).toContainText('Too early');
  await waiting.getByRole('button', { name: 'Edit' }).click();
  await expect(waiting).toHaveCount(0);
  await expect(composer.getByLabel('Message')).toHaveValue('Too early');

  const [first] = await turns(page, conversationId);
  expect(first.effort).toBe('low');
  await runnerEvents(page, first.runId, [
    ['status', { status: 'running' }],
    [
      'session',
      { provider: 'openrouter', root: true, effort: { requested: 'low', applied: 'low' } },
    ],
    ['tool', { name: 'Read', phase: 'started', id: 't1' }],
    ['message', { text: 'First answer', delta: false }],
    ['status', { status: 'completed' }],
  ]);
  await expect(page.getByText('First answer')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Think Low', { exact: true })).toBeVisible();

  // The second message picks another model and Think; the agent chip is locked now.
  await expect(composer.getByLabel('Agent')).toHaveCount(0);
  await choose(composer.getByLabel('Model'), 'gpt-6.2-sol');
  await composer.getByRole('radio', { name: 'High' }).click();
  await composer.getByLabel('Message').fill('Second **chat** fixture; do not execute');
  // Write / Preview only: no formatting toolbar in the composer (#206).
  await expect(composer.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0);
  await composer.getByRole('tab', { name: 'Preview' }).click();
  await expect(composer.locator('.md-preview strong')).toHaveText('chat');
  await composer.getByRole('tab', { name: 'Write' }).click();
  await composer.getByLabel('Message').press('ControlOrMeta+Enter');
  await expect(page.getByText('gpt-6.2-sol · Think High')).toBeVisible();
  const second = (await turns(page, conversationId))[1];
  expect(second).toMatchObject({ model: 'gpt-6.2-sol', effort: 'high' });

  // An approval shows inline; deciding here clears it from the Approvals tab too.
  await runnerEvents(page, second.runId, [
    ['status', { status: 'running' }],
    ['approval', { toolName: 'Bash', approvalId: randomUUID(), input: { command: 'ls' } }],
  ]);
  const thread = page.getByRole('region', { name: 'Conversation' });
  await thread.getByRole('button', { name: 'Approve' }).click({ timeout: 10000 });
  await expect(thread.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const state = await (await page.request.get('/api/v1/state')).json();
  expect(state.approvals.map((a: { runId: string }) => a.runId)).not.toContain(second.runId);

  await composer.getByRole('button', { name: 'Stop' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Cancellation requested' }),
  ).toBeVisible();
  // Without a host runner the cancel waits as a command; an attached runner may end it at once.
  await expect
    .poll(async () => {
      const commands = await (
        await page.request.get('/api/v1/runner/commands', {
          headers: { Authorization: `Bearer ${env('RUNNER_TOKEN')}` },
        })
      ).json();
      if (commands.some((c: any) => c.type === 'cancel' && c.runId === second.runId)) return true;
      return ['cancelled', 'failed'].includes((await turns(page, conversationId))[1].status);
    })
    .toBe(true);
});
