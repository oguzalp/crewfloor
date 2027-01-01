import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

test('add, check status, edit and remove a connection; runtimes show project roots', async ({
  page,
}) => {
  const suffix = Date.now().toString(36).toUpperCase();
  // Set on no host, so an attached real runner reports the same `false`.
  const ref = `CREWFLOOR_E2E_MISSING_${suffix}`;
  const root = `/e2e/roots/${suffix}`;
  const name = `E2E key ${suffix}`;
  const beat = () =>
    page.request.post('/api/v1/runner/heartbeat', {
      headers: { Authorization: `Bearer ${runnerToken}` },
      data: {
        protocolVersion: 1,
        providers: {},
        activeRunIds: [],
        connections: { [ref]: false },
        projectRoots: [root],
      },
    });

  await page.goto('/settings/connections');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Connections', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add connection' }).click();
  const dialog = page.getByRole('dialog');
  // SelectField renders its options only while open (#189).
  await dialog.getByLabel('Kind').click();
  await expect(
    page.getByRole('option', { name: /Codex: your own sign-in on the runner host/ }),
  ).toBeVisible();
  // Close it on the default kind; Escape would close the dialog too.
  await page.getByRole('option', { name: 'Anthropic API key' }).click();
  // Paste key is the default source (#219); this test covers the environment variable one.
  await expect(dialog.getByRole('radio', { name: 'Paste key' })).toBeChecked();
  await dialog.getByText('Environment variable', { exact: true }).click();
  await expect(dialog).toContainText('Never paste the key here');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Environment variable name').fill(ref);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByTestId('connection-row').filter({ hasText: name });
  await expect(row).toContainText(ref);
  // A real runner re-posts every 2 s without the fixture root, so keep posting until both show.
  await expect(async () => {
    expect((await beat()).ok()).toBe(true);
    await page.reload();
    await expect(row).toContainText('missing', { timeout: 1500 });
  }).toPass({ timeout: 20000 });

  // Test connection (#219): on the suite's own stack, answer as the runner would. Its pending
  // command list holds stale fixtures, so the command is read from the database. Against WEB_URL
  // the stack's real runner answers instead.
  await row.getByRole('button', { name: 'Test' }).click();
  await expect(page.getByText(`Testing ${name} on the host runner`)).toBeVisible();
  if (!process.env.WEB_URL) {
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const [command] = await sql`SELECT id, payload->>'connectionId' AS "connectionId" FROM commands
      WHERE type='connection.test' AND status='pending' AND payload->>'name'=${name}`;
    await sql.end();
    const answer = await page.request.post(
      `/api/v1/runner/connections/${command.connectionId}/test`,
      {
        headers: { Authorization: `Bearer ${runnerToken}` },
        data: { commandId: command.id, accountLabel: 'e2e-account', error: null },
      },
    );
    expect(answer.ok()).toBe(true);
  }
  await expect(async () => {
    await page.reload();
    await expect(row.getByTestId('connection-test-result')).toContainText(
      /e2e-account|not configured on this host/,
      { timeout: 1500 },
    );
  }).toPass({ timeout: 20000 });

  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog.getByLabel('Kind')).toBeDisabled();
  await dialog.getByLabel('Name', { exact: true }).fill(name + ' edited');
  await dialog.getByRole('button', { name: 'Save' }).click();
  const edited = page.getByTestId('connection-row').filter({ hasText: name + ' edited' });
  await expect(edited).toBeVisible();
  // An edit clears the last test result.
  await expect(edited.getByTestId('connection-test-result')).toHaveCount(0);

  page.once('dialog', (d) => void d.accept());
  await edited.getByRole('button', { name: 'Remove' }).click();
  await expect(edited).toBeHidden();

  // Project roots are on the Runtimes page (#189).
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Runtimes' })
    .click();
  await expect(page.getByRole('heading', { name: 'Project roots' })).toBeVisible();
  // A real runner re-posts every 2 s without the fixture root, so keep posting until it shows.
  await expect(async () => {
    expect((await beat()).ok()).toBe(true);
    await page.reload();
    await expect(page.getByText(root)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30000 });
});

test('a pasted key is sealed in the browser; the API receives only ciphertext (#219)', async ({
  page,
}) => {
  const suffix = Date.now().toString(36).toUpperCase();
  const name = `E2E sealed ${suffix}`;
  const secret = `e2e-pasted-${suffix}-k9Qz`;
  const ecdh = crypto.createECDH('prime256v1');
  const sealKey = {
    keyId: crypto.randomBytes(8).toString('hex'),
    publicKey: ecdh.generateKeys().toString('base64'),
  };
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) bodies.push(r.postData() ?? '');
  });
  await page.goto('/settings/connections');
  await signIn(page);
  // A real runner re-posts its own key every 2 s; either key works for sealing.
  const beat = await page.request.post('/api/v1/runner/heartbeat', {
    headers: { Authorization: `Bearer ${runnerToken}` },
    data: { protocolVersion: 1, providers: {}, activeRunIds: [], sealKey },
  });
  expect(beat.ok()).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Add connection' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('textbox', { name: /^Secret/ }).fill(secret);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('connection-row').filter({ hasText: name });
  await expect(row).toContainText(`sealed key ····${secret.slice(-4)}`);
  expect(bodies.some((b) => b.includes('sealedSecret'))).toBe(true);
  expect(bodies.join('\n')).not.toContain(secret);

  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toBeHidden();
});

test('Connect with … shows the setup steps until the runner has the app', async ({ page }) => {
  // The page polls /state; only the runner's list of OAuth apps is replaced.
  let apps: string[] = [];
  await page.route('**/api/v1/state*', async (route) => {
    const response = await route.fetch();
    const state = await response.json().catch(() => null);
    if (!state?.settings) return route.fulfill({ response });
    state.settings.runner = { ...state.settings.runner, oauthProviders: apps };
    await route.fulfill({ response, json: state });
  });
  await page.goto('/settings/connections');
  await signIn(page);
  for (const label of ['Linear', 'Asana', 'Notion', 'Jira', 'GitLab', 'Bitbucket'])
    await expect(page.getByRole('button', { name: `Connect with ${label}` })).toBeVisible();

  await page.getByRole('button', { name: 'Connect with GitLab' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set up GitLab' });
  await expect(dialog).toContainText('/api/v1/oauth/callback/gitlab');
  await expect(dialog).toContainText('GITLAB_OAUTH_CLIENT_ID=');
  await expect(dialog).toContainText('write_repository');
  const connect = dialog.getByRole('button', { name: 'Connect with GitLab' });
  await expect(connect).toBeDisabled();

  apps = ['gitlab'];
  await expect(connect).toBeEnabled({ timeout: 20000 });
  const start = page.waitForRequest((r) => r.url().endsWith('/api/v1/oauth/gitlab/start'));
  await page.route('**/api/v1/oauth/gitlab/start', (route) =>
    route.fulfill({ status: 400, json: { error: 'stopped by the test' } }),
  );
  await connect.click();
  await start;
  await expect(dialog).toBeHidden();
});
