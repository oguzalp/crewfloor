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

test('a question from the agent is answered from its card (#42)', async ({ page }) => {
  const run = await fixtureApproval(page, 'AskUserQuestion', {
    data: {
      input: {
        questions: [
          {
            question: 'Open the PR now?',
            header: 'PR',
            options: [{ label: 'Yes' }, { label: 'No', description: 'Wait for review' }],
            multiSelect: false,
          },
        ],
      },
    },
  });
  await page.reload();
  await page.getByRole('button', { name: 'Open approvals' }).click();
  const card = page.locator('li', { hasText: run.id.slice(0, 8) });
  await expect(card.getByText('Open the PR now?')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const send = card.getByRole('button', { name: 'Send answers' });
  await expect(send).toBeDisabled();
  await card.getByRole('radio', { name: 'No Wait for review' }).check();
  await send.click();
  await expect(card).toHaveCount(0);
  const detail = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
  const resolved = detail.events.find((e: { type: string }) => e.type === 'approval_resolved');
  expect(resolved.data).toMatchObject({ decision: 'allow', answers: { 'Open the PR now?': 'No' } });
});
