import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

const env = readFileSync('.env', 'utf8');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

/** The spec plays the runner, as the e2e stack has none. */
test('clone a repository, see a failure and retry (#7)', async ({ page }) => {
  const repo = `app-${Date.now().toString(36)}`;
  const headers = { Authorization: `Bearer ${runnerToken}` };
  const asRunner = (endpoint: string, data: object) =>
    page.request.post(`/api/v1/runner/${endpoint}`, { headers, data });
  const answer = async (projectId: string, error: string | null) => {
    const pending = await page.request.get('/api/v1/runner/commands', { headers });
    const command = ((await pending.json()) as { id: string; type: string; payload: any }[]).find(
      (c) => c.type === 'project.clone' && c.payload.projectId === projectId,
    )!;
    await asRunner(`commands/${command.id}/ack`, {});
    const res = await asRunner(`projects/${projectId}/folder`, { commandId: command.id, error });
    expect(res.ok()).toBe(true);
  };

  await page.goto('/settings/projects');
  await signIn(page);
  const beat = await asRunner('heartbeat', {
    protocolVersion: 1,
    providers: {},
    activeRunIds: [],
    connections: {},
    projectRoots: ['/srv/work'],
  });
  expect(beat.ok()).toBe(true);
  await page.getByRole('button', { name: 'Add project' }).click({ timeout: 60000 });
  const dialog = page.getByRole('dialog', { name: 'Add a project' });
  await dialog.getByRole('tab', { name: 'Clone from Git' }).click();
  const address = dialog.getByLabel('Repository address');
  await address.fill('file:///etc/passwd');
  await expect(dialog.getByRole('status')).toContainText('https://');
  await address.fill(`https://github.com/acme/${repo}.git`);
  await expect(dialog.getByLabel('Project name')).toHaveValue(repo);
  await expect(dialog.getByTestId('clone-folder')).toContainText(`/srv/work/${repo}`);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/clone-dialog.png` });
  const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/projects/clone'));
  await dialog.getByRole('button', { name: 'Clone repository' }).click();
  const project = await (await created).json();
  await expect(dialog).toBeHidden();

  await page.getByLabel('Search projects by name or path…').fill(repo);
  const row = page.getByRole('row', { name: repo });
  await expect(row).toContainText('Cloning…');
  await expect(row).toContainText(`https://github.com/acme/${repo}.git`);
  await answer(project.id, 'The repository was not found');
  await expect(row).toContainText('The repository was not found', { timeout: 15000 });
  await row.getByRole('button', { name: `Retry ${repo}` }).click();
  await expect(row).toContainText('Cloning…');
  await answer(project.id, null);
  await row.getByRole('button', { name: `Settings for ${repo}` }).click({ timeout: 15000 });
  await expect(
    page.getByRole('checkbox', { name: `Separate worktree per run for ${repo}` }),
  ).toBeChecked();
  const fetches = page.getByRole('checkbox', { name: `Fetch before each run for ${repo}` });
  await expect(fetches).toBeChecked();
  await fetches.click();
  await expect(fetches).not.toBeChecked();
});
