import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const runnerToken =
  process.env.RUNNER_TOKEN ||
  /^RUNNER_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const headers = { Authorization: `Bearer ${runnerToken}` };

function sessionEvent(data: Record<string, unknown>, at = new Date()) {
  return {
    id: randomUUID(),
    sourceId: randomUUID(),
    sequence: 0,
    type: 'session',
    runId: null,
    at: at.toISOString(),
    data: { status: 'running', evidence: 'hook', ...data },
  };
}

// #237: an external session's detail page shows its captured timeline and subagents.
// #238: its header shows server token totals and the transcript's context size.
test('external session detail shows the captured timeline, subagents and capture level', async ({
  page,
}) => {
  await page.goto('/sessions');
  await signIn(page);
  const stamp = Date.now();
  const root = `detail-${stamp}`;
  const title = `Detail fixture ${stamp}`;
  const content = [
    { kind: 'prompt', text: 'Fix the **failing** test' },
    { kind: 'thinking', text: 'Hidden reasoning fixture' },
    {
      kind: 'tool_call',
      toolName: 'Edit',
      toolUseId: `tu-${stamp}`,
      text: JSON.stringify({
        file_path: '/repo/a.ts',
        old_string: 'old line',
        new_string: 'new line',
      }),
    },
    { kind: 'tool_result', toolName: 'Edit', toolUseId: `tu-${stamp}`, text: '"Edited a.ts"' },
    { kind: 'assistant', text: 'All **green** now', inputTokens: 1200, outputTokens: 34 },
  ];
  const events = [
    sessionEvent({
      nativeId: root,
      provider: 'claude',
      title,
      path: '/unregistered/detail',
      model: 'claude-fixture-model',
      activity: 'Response finished',
      content,
    }),
    // #238: a transcript tail event adds content and the context size; usage repeated across
    // lines of one provider message counts once in the server totals.
    sessionEvent({
      nativeId: root,
      provider: 'claude',
      transcript: true,
      contextTokens: 41000,
      content: ['a', 'b'].map((part) => ({
        kind: 'assistant',
        text: `Tail reply ${part}`,
        key: `tail-${stamp}-${part}`,
        inputTokens: 10,
        outputTokens: 6,
        data: { messageId: `msg-${stamp}`, cacheReadTokens: 500, cacheCreationTokens: 0 },
      })),
    }),
    sessionEvent({
      nativeId: `${root}-sub`,
      parentId: root,
      provider: 'claude',
      title: `Subagent ${stamp}`,
      activity: 'Using Read',
    }),
    sessionEvent({ nativeId: `${root}-codex`, provider: 'codex', title: `Codex ${stamp}` }),
  ];
  expect((await page.request.post('/api/v1/runner/events', { headers, data: events })).ok()).toBe(
    true,
  );
  const heartbeat = await page.request.post('/api/v1/runner/heartbeat', {
    headers,
    data: {
      protocolVersion: 1,
      providers: {},
      activeRunIds: [],
      localObservation: {},
      localCapture: { claude: 'activity' },
    },
  });
  expect(heartbeat.ok()).toBe(true);
  await page.reload();

  await page.getByRole('link', { name: title, exact: true }).click();
  // The first visit compiles the route under `next dev`.
  await expect(page).toHaveURL(new RegExp(`/sessions/claude%3A${root}$`), { timeout: 15000 });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('/unregistered/detail')).toBeVisible();
  await expect(page.getByText('claude-fixture-model')).toBeVisible();
  await expect(page.getByText('1,210 in · 40 out · 500 cache read')).toBeVisible();
  await expect(page.getByText('41,000 tokens')).toBeVisible();
  await expect(page.getByText('Observation only · continue in the provider')).toBeVisible();
  await expect(page.locator('.session-facts')).toContainText('Activity');

  const timeline = page.locator('.session-timeline');
  // Prompts show as typed; assistant text renders as Markdown.
  await expect(timeline.locator('.session-message.prompt')).toContainText(
    'Fix the **failing** test',
  );
  await expect(timeline.locator('.session-message.assistant strong')).toHaveText('green');
  await expect(timeline.getByText('Hidden reasoning fixture')).toBeHidden();
  await timeline.getByText('Thinking').click();
  await expect(timeline.getByText('Hidden reasoning fixture')).toBeVisible();
  const chip = timeline.locator('.session-tool');
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('summary')).toContainText('/repo/a.ts');
  await chip.locator('summary').click();
  await expect(chip.getByText('-old line')).toHaveClass(/text-status-stopped/);
  await expect(chip.getByText('+new line')).toHaveClass(/text-status-done/);
  await expect(chip.getByText('Edited a.ts')).toBeVisible();

  await page.getByRole('link', { name: `Subagent ${stamp}` }).click();
  await expect(page.getByRole('heading', { name: `Subagent ${stamp}` })).toBeVisible();
  await expect(page.getByText('Subagent of')).toBeVisible();

  await page.goto(`/sessions/codex%3A${root}-codex`);
  await expect(page.getByRole('heading', { name: 'Only status is captured' })).toBeVisible();
  await page.getByRole('link', { name: 'Open Local monitoring settings' }).click();
  await expect(page).toHaveURL(/\/sessions#local-monitoring$/);

  await page.goto('/sessions/claude%3Anot-a-session');
  await expect(page.getByRole('heading', { name: 'Session not found' })).toBeVisible();
});
