import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const runnerToken =
  process.env.RUNNER_TOKEN ||
  /^RUNNER_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const headers = { Authorization: `Bearer ${runnerToken}` };

test.beforeEach(async ({ page }) => {
  await page.goto('/sessions');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'External sessions', exact: true })).toBeVisible();
});

// Ported from manager.spec.ts: local agents tree, stale evidence and monitoring toggles.
test('local agents show real persisted activity, stale evidence and monitoring setup', async ({
  page,
}) => {
  const stamp = Date.now();
  const events = ['claude', 'codex', 'cursor'].map((provider, index) => ({
    id: randomUUID(),
    sourceId: randomUUID(),
    sequence: 0,
    type: 'session',
    runId: null,
    at: new Date(stamp - (index === 2 ? 120000 : 0)).toISOString(),
    data: {
      nativeId: `browser-${stamp}-${provider}`,
      provider,
      title: `Local ${provider} fixture ${stamp}`,
      path: `/unregistered/project-${provider}`,
      status: 'running',
      evidence: 'hook',
      activity: 'Using Read',
      ...(provider === 'claude' ? { message: 'Claude fixture response' } : {}),
    },
  }));
  expect((await page.request.post('/api/v1/runner/events', { headers, data: events })).ok()).toBe(
    true,
  );
  await page.reload();
  const panel = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /^Local agents/ }) });
  for (const event of events)
    await expect(panel.getByText(event.data.title, { exact: true })).toBeVisible();
  const stale = panel.locator('.session-row').filter({ hasText: events[2].data.title });
  await expect(stale).toContainText('Stale observation');
  await expect(stale.locator('.badge')).toHaveText('unknown');
  await panel.getByRole('button', { name: `Expand ${events[0].data.title}` }).click();
  await expect(panel.locator('.local-activity')).toContainText('Using Read');
  await expect(panel.locator('.local-activity')).toContainText('Claude fixture response');

  await page.getByRole('link', { name: 'Tasks', exact: true }).click();
  const localCard = page.locator('.local-task-card').filter({ hasText: events[0].data.title });
  await expect(localCard).toBeVisible({ timeout: 15000 });
  await expect(localCard).toContainText('running');
  await localCard.getByRole('link', { name: 'View agent details' }).click();
  await expect(page).toHaveURL(/\/sessions$/, { timeout: 15000 });
  await expect(page.getByText(events[0].data.title, { exact: true })).toBeVisible();

  expect(
    (
      await page.request.post('/api/v1/runner/heartbeat', {
        headers,
        data: { protocolVersion: 1, providers: {}, activeRunIds: [], localObservation: {} },
      })
    ).ok(),
  ).toBe(true);
  // Intercepted: a host runner attached during e2e would otherwise install real global hooks.
  const bodies: unknown[] = [];
  await page.route('**/api/v1/observation/local', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  const enableCursor = page.getByRole('button', { name: 'Enable Cursor', exact: true });
  await expect(enableCursor).toBeEnabled({ timeout: 10000 });
  await enableCursor.click();
  await expect(page.getByRole('status')).toContainText('Monitoring change queued');
  expect(bodies).toEqual([{ provider: 'cursor', enabled: true }]);

  // #236: capture level per provider, intercepted for the same reason.
  const levels: unknown[] = [];
  await page.route('**/api/v1/observation/local/capture', async (route) => {
    levels.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, contentType: 'application/json', body: '{"ok":true}' });
  });
  const select = page.getByRole('combobox', { name: 'Codex capture level' });
  await expect(select).toContainText('Status only');
  await select.click();
  await page.getByRole('option', { name: 'Activity' }).click();
  await expect(page.getByRole('status')).toContainText('Capture level change queued');
  expect(levels).toEqual([{ provider: 'codex', level: 'activity' }]);
  page.once('dialog', (dialog) => void dialog.accept());
  await page
    .locator('.provider-setting', { hasText: 'Codex' })
    .getByRole('button', { name: 'Delete captured content' })
    .click();
  await expect(page.getByRole('status')).toContainText(/Deleted \d+ captured items/);
});
