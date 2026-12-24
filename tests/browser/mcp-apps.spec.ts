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
