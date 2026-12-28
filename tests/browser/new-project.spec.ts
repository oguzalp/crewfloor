import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';
import { showView } from './tasks-page';

const env = readFileSync('.env', 'utf8');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';

/** The spec plays the runner, as the e2e stack has none. */
test('start a project from a name, see a failure, retry and get its folder (#158)', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name = `Güz Kampanyası ${suffix}`;
  const path = `/srv/work/guz-kampanyasi-${suffix}`;
  const asRunner = (endpoint: string, data: object) =>
    page.request.post(`/api/v1/runner/${endpoint}`, {
      headers: { Authorization: `Bearer ${runnerToken}` },
      data,
    });
  const answer = async (projectId: string, error: string | null) => {
    const pending = await page.request.get('/api/v1/runner/commands', {
      headers: { Authorization: `Bearer ${runnerToken}` },
    });
    const command = ((await pending.json()) as { id: string; type: string; payload: any }[]).find(
      (c) => c.type === 'project.create' && c.payload.projectId === projectId,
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
  await dialog.getByLabel('Project name').fill(name);
  await dialog.getByLabel('What do you want to achieve?').fill(`Reach 100 readers ${suffix}`);
  await expect(dialog.getByTestId('new-project-folder')).toContainText(path);
  const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/projects/new'));
  await dialog.getByRole('button', { name: 'Create project' }).click();
  const project = await (await created).json();
  await expect(dialog).toBeHidden();

  await page.getByLabel('Search projects by name or path…').fill(suffix);
  const row = page.getByRole('row', { name });
  await expect(row).toContainText('Making its folder…');
  await answer(project.id, `${path} already exists`);
  await expect(row).toContainText('already exists', { timeout: 15000 });
  await expect(row.getByRole('button', { name: `Remove ${name}` })).toBeVisible();

  await row.getByRole('button', { name: `Retry ${name}` }).click();
  await expect(row).toContainText('Making its folder…');
  await answer(project.id, null);
  await row.getByRole('button', { name: `Settings for ${name}` }).click({ timeout: 15000 });
  const worktrees = page.getByRole('checkbox', { name: `Separate worktree per run for ${name}` });
  await expect(worktrees).not.toBeChecked();
  await worktrees.click();
  await expect(worktrees).toBeChecked();

  await page.goto('/tasks');
  await showView(page, 'Goals');
  await expect(page.getByText(`Reach 100 readers ${suffix}`).first()).toBeVisible({
    timeout: 30000,
  });
});
