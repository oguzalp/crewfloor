import { test, expect, type Page } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { signIn } from './sign-in';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';
const ecdh = crypto.createECDH('prime256v1');
const sealKey = {
  keyId: crypto.randomBytes(8).toString('hex'),
  publicKey: ecdh.generateKeys().toString('base64'),
};

async function open(page: Page) {
  await page.goto('/mcp');
  await signIn(page);
  const beat = await page.request.post('/api/v1/runner/heartbeat', {
    headers: { Authorization: `Bearer ${runnerToken}` },
    data: { protocolVersion: 1, providers: {}, activeRunIds: [], sealKey },
  });
  expect(beat.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Apps (MCP)', exact: true })).toBeVisible();
}
const remove = async (page: Page, name: string) => {
  const row = page.getByTestId('mcp-row').filter({ hasText: name });
  await row.getByRole('button', { name, exact: true }).click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(row).toBeHidden();
};

test('Add app: the list lines up with the title and every app shows its logo', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  const logos = dialog.locator('li img');
  await expect(logos).toHaveCount(6);
  await expect
    .poll(() => logos.evaluateAll((all) => all.every((x) => (x as HTMLImageElement).naturalWidth)))
    .toBe(true);
  const left = async (selector: string) =>
    (await dialog.locator(selector).first().boundingBox())!.x;
  expect(await left('li')).toBe(await left('h2'));
});

test('Gmail: setup steps, sealed client, and the way to the Google sign-in (#174)', async ({
  page,
}) => {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) bodies.push(r.postData() ?? '');
  });
  await open(page);
  // The runner's part: it made the sign-in address. The provider's page is a stand-in.
  await page.route('**/api/v1/oauth/attempts/*', (route) =>
    route.fulfill({
      json: { status: 'waiting', authorizeUrl: 'https://accounts.google.com/stand-in' },
    }),
  );
  await page.route('https://accounts.google.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Google stand-in</h1>' }),
  );

  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add Gmail' }).click();
  await expect(dialog.getByText('/api/v1/oauth/callback/google')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Allow changes' })).not.toBeChecked();
  await dialog.getByLabel('Client ID').fill('e2e-client');
  await dialog.getByLabel('Client secret').fill('e2e-secret-sentinel');
  await dialog.getByRole('button', { name: 'Connect with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Google stand-in' })).toBeVisible();
  expect(bodies.join('\n')).not.toContain('e2e-secret-sentinel');

  // Back without a finished sign-in: the app waits, and the next Google app needs no client.
  await page.goto('/mcp');
  const row = page.getByTestId('mcp-row').filter({ hasText: 'gmail' });
  await expect(row).toContainText('not connected');
  await expect(row.getByRole('button', { name: 'Check' })).toBeDisabled();
  await page.getByRole('button', { name: 'Add app' }).click();
  await dialog.getByRole('button', { name: 'Add Google Drive' }).click();
  await expect(dialog).toContainText('Uses the client of gmail');
  await expect(dialog.getByLabel('Client secret')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await remove(page, 'gmail');
});

test('Salesforce: org, servers and setup steps, without a consumer secret (#174)', async ({
  page,
}) => {
  await open(page);
  await page.route('**/api/v1/oauth/attempts/*', (route) =>
    route.fulfill({
      json: { status: 'waiting', authorizeUrl: 'https://test.salesforce.com/stand-in' },
    }),
  );
  await page.route('https://test.salesforce.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Salesforce stand-in</h1>' }),
  );
  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add Salesforce' }).click();
  await expect(dialog.getByText('/api/v1/oauth/callback/salesforce')).toBeVisible();
  await expect(dialog).toContainText('charges a production org');
  await dialog.getByRole('combobox', { name: 'Org' }).click();
  await page.getByRole('option', { name: 'Sandbox or scratch org' }).click();
  await expect(dialog).toContainText('does not charge for calls to a sandbox');
  await expect(dialog.getByRole('checkbox', { name: 'SObject Reads' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Allow changes' })).toHaveCount(0);
  const other = dialog.getByLabel('Another server');
  const addServer = dialog.getByRole('button', { name: 'Add server' });
  await other.fill('https://attacker.example/custom/orders');
  await addServer.click();
  await expect(dialog.getByRole('alert')).toContainText('Paste a server URL');
  // The address from Setup ticks its server and names the org's own sign-in page.
  await other.fill(
    'https://api.salesforce.com/platform/mcp/v1/d/acme--uat/sandbox/platform/headless',
  );
  await other.press('Enter');
  await expect(dialog.getByRole('checkbox', { name: 'Salesforce', exact: true })).toBeChecked();
  await expect(dialog).toContainText('Signs in at acme--uat.sandbox.my.salesforce.com');
  await other.fill('custom/orders');
  await addServer.click();
  await expect(dialog.getByText('custom/orders', { exact: true })).toBeVisible();
  await dialog.getByLabel('Consumer key').fill('e2e-key');
  await dialog.getByRole('button', { name: 'Connect with Salesforce' }).click();
  await expect(page.getByRole('heading', { name: 'Salesforce stand-in' })).toBeVisible();
  await page.goto('/mcp');
  const rows = page.getByTestId('mcp-row').filter({ hasText: 'salesforce' });
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Salesforce · sandbox · SObject Reads');
  await expect(rows.first()).toContainText('not connected');
  for (const name of ['salesforce-headless', 'salesforce-orders', 'salesforce'])
    await remove(page, name);
});

test('Salesforce: another server for a connected org needs no key (#174)', async ({ page }) => {
  await open(page);
  // A connected org, without a sign-in at Salesforce: only its account name is made up.
  const created = await page.request.post('/api/v1/mcp-servers/apps', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      app: 'salesforce',
      client: { sealed: Buffer.alloc(200, 1).toString('base64'), keyId: sealKey.keyId },
      servers: ['platform/sobject-reads'],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.route('**/api/v1/state*', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const x of json.mcpServers ?? [])
      if (x.name === 'salesforce') x.accountLabel = 'acme.my.salesforce.com';
    await route.fulfill({ response, json });
  });
  await page.reload();
  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add Salesforce' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Org' })).toContainText(
    'acme.my.salesforce.com',
  );
  await expect(dialog.getByLabel('Consumer key')).toHaveCount(0);
  const connect = dialog.getByRole('button', { name: 'Connect with Salesforce' });
  await expect(connect).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'SObject Mutations' }).check();
  await expect(connect).toBeEnabled();
  await page.keyboard.press('Escape');
  await remove(page, 'salesforce');
});

test('Slack: the manifest follows Allow changes (#174)', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add Slack' }).click();
  const manifest = dialog.locator('pre');
  await expect(manifest).toContainText('"is_mcp_enabled":true');
  // Slack refuses a manifest whose bot user has no bot scope.
  await expect(manifest).toContainText('"bot":["users:read"]');
  await expect(manifest).toContainText(/http:\/\/localhost:\d+\/api\/v1\/oauth\/callback\/slack/);
  await expect(manifest).not.toContainText('chat:write');
  await dialog.getByRole('checkbox', { name: 'Allow changes' }).check();
  await expect(manifest).toContainText('chat:write');
  await expect(dialog.getByLabel('Client secret')).toBeVisible();
});

test('monday.com: added with a pasted token, then renamed and removed', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add monday.com' }).click();
  await dialog.getByLabel('API token').fill('e2e-monday-token');
  await dialog.getByRole('button', { name: 'Add monday.com' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('mcp-row').filter({ hasText: 'monday.com' });
  await expect(row).toContainText('signed in with a token');
  await row.getByRole('button', { name: 'monday', exact: true }).click();
  await dialog.getByLabel('Name').fill('boards');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('boards');
  await remove(page, 'boards');
});
