import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

test('add an MCP server, grant it to a department, and pick it in the agent editor', async ({
  page,
}) => {
  const name = 'e2e-' + Date.now().toString(36);
  const drawer = page.getByRole('dialog');
  await page.goto('/mcp');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Apps (MCP)', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'MCP server' }).click();
  await expect(drawer).toContainText('never the secret');
  await drawer.getByLabel(/^Name/).fill(name);
  await drawer.getByLabel(/^Command/).fill('npx');
  await drawer.getByLabel(/^Arguments/).fill('-y\n@modelcontextprotocol/server-github');
  await drawer.getByRole('button', { name: 'Add environment variable' }).click();
  await drawer.getByLabel('Environment variable name 1').fill('GITHUB_TOKEN');
  await drawer.getByLabel('Environment variable host variable 1').fill('GITHUB_TOKEN');
  await drawer.getByRole('button', { name: 'Add server' }).click();
  await expect(drawer).toBeHidden();

  const row = page.getByTestId('mcp-row').filter({ hasText: name });
  await expect(row).toContainText('stdio · npx');
  await expect(row).toContainText('No access yet');
  await expect(row.getByRole('switch', { name: `Enable ${name}` })).toBeChecked();

  await row.getByRole('button', { name: 'Access' }).click();
  await drawer.getByRole('checkbox', { name: 'Engineering', exact: true }).check();
  await drawer.getByLabel('Tools for Engineering').fill('create_pr, list_issues');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
  await expect(row).toContainText('Engineering');

  // A granted server cannot be deleted; the refusal shows in the drawer.
  await row.getByRole('button', { name }).click();
  page.once('dialog', (d) => void d.accept());
  await drawer.getByRole('button', { name: 'Delete' }).click();
  await expect(drawer.getByRole('alert')).toContainText('Used by Engineering');
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/agents');
  await page.getByRole('button', { name: 'New agent' }).click();
  await expect(
    drawer.getByRole('group', { name: 'MCP access' }).getByRole('button', { name }),
  ).toBeVisible();
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/mcp');
  await row.getByRole('button', { name: 'Access' }).click();
  await drawer.getByRole('checkbox', { name: 'Engineering', exact: true }).uncheck();
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('No access yet');
  await row.getByRole('button', { name }).click();
  page.once('dialog', (d) => void d.accept());
  await drawer.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toBeHidden();
});

test('the office strip lists only the servers that are on, with their real health', async ({
  page,
}) => {
  const name = 'e2e-strip-' + Date.now().toString(36);
  await page.goto('/mcp');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Apps (MCP)', exact: true })).toBeVisible();
  const created = await page.request.post('/api/v1/mcp-servers', {
    data: { name, transport: 'stdio', command: 'npx' },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  await page.goto('/office');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const strip = page.getByLabel('MCP servers');
  const item = strip.locator('.office-mcp').filter({ hasText: name });
  await expect(item.getByRole('img', { name: 'Health: Not checked' })).toBeVisible();

  await page.goto('/mcp');
  await page.getByRole('switch', { name: `Enable ${name}` }).click();
  await expect(page.getByRole('switch', { name: `Enable ${name}` })).not.toBeChecked();
  await page.goto('/office');
  await expect(page.getByLabel('3D office')).toBeVisible();
  await expect(item).toHaveCount(0);

  await page.request.delete(`/api/v1/mcp-servers/${id}`);
});
