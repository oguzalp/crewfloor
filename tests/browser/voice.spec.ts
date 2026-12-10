import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const env = (key: string) =>
  process.env[key] || new RegExp(`^${key}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1];
const runnerHeaders = { Authorization: `Bearer ${env('RUNNER_TOKEN') || ''}` };

test.beforeEach(async ({ page }) => {
  // Records utterances instead of speaking them.
  await page.addInitScript(() => {
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    class FakeUtterance {
      rate = 1;
      pitch = 1;
      voice = null;
      constructor(public text: string) {}
    }
    Object.assign(window, { SpeechSynthesisUtterance: FakeUtterance });
    // A getter on window: plain assignment leaves the browser's own object in place.
    Object.defineProperty(window, 'speechSynthesis', {
      value: { getVoices: () => [], speak: (u: FakeUtterance) => spoken.push(u.text) },
    });
  });
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

test('with voice on, an approval is spoken once with the agent name', async ({ page }) => {
  const name = `Voice${Date.now().toString().slice(-8)}`;
  const agent = await (
    await page.request.post('/api/v1/agents', { data: { name, runtime: 'codex', voice: 'calm' } })
  ).json();
  // A paused agent's run stays queued, so no runner ever executes this fixture.
  await page.request.post('/api/v1/kill-switch', {
    data: { scope: 'agent', id: agent.id, action: 'pause' },
  });
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: 'Voice fixture', path: `${process.cwd()}/test-results/voice-${Date.now()}` },
    })
  ).json();
  const run = await (
    await page.request.post('/api/v1/runs', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        projectId: project.id,
        provider: 'codex',
        agentId: agent.id,
        prompt: 'Voice fixture; do not execute',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      },
    })
  ).json();

  const toggle = page.getByRole('button', { name: 'Voice', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // The run must be in the snapshot before its approval arrives, so the agent has a name.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  const posted = await page.request.post('/api/v1/runner/events', {
    headers: runnerHeaders,
    data: [
      {
        id: randomUUID(),
        runId: run.id,
        sourceId: randomUUID(),
        sequence: 0,
        type: 'approval',
        data: { toolName: 'Bash', approvalId: randomUUID() },
        at: new Date().toISOString(),
      },
    ],
  });
  expect(posted.ok()).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken))
    .toEqual([`${name} is waiting for your approval.`]);
});

test('voice is off by default and speaks nothing', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('am-voice'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(await page.evaluate(() => (window as unknown as { spoken: string[] }).spoken)).toEqual([]);
});
