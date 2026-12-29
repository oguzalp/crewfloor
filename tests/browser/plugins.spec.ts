import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import { signIn } from './sign-in';

const fromEnvFile = (name: string) =>
  process.env[name] ||
  new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';

type Plugin = Record<string, unknown> & { installed: boolean };
// The runner's report replaces the installed set, so the fixture report keeps the real plugins.
const report = (request: APIRequestContext, plugins: Plugin[]) =>
  request.post('/api/v1/runner/plugins', {
    headers: { Authorization: `Bearer ${fromEnvFile('RUNNER_TOKEN')}` },
    data: {
      plugins: plugins
        .filter((p) => p.installed)
        .map(({ name, marketplace, version, path, contents }) => ({
          name,
          marketplace,
          version,
          path,
          contents,
        })),
      errors: [],
    },
  });

test('host plugins: light ones for all agents, heavy ones by grant, shown in the agent editor', async ({
  page,
}) => {
  const id = Date.now().toString(36);
  const empty = { skills: [], agents: [], commands: [], hooks: [], mcpServers: [] };
  const fixture = (name: string, contents: object) => ({
    name,
    marketplace: 'e2e',
    version: '1.0.0',
    path: `/fixture/.claude/plugins/cache/e2e/${name}/1.0.0`,
    contents: { ...empty, ...contents },
    installed: true,
  });
  const light = fixture(`e2e-light-${id}`, { skills: [{ name: 'draft', description: 'Drafts' }] });
  const heavy = fixture(`e2e-heavy-${id}`, { hooks: ['SessionStart'] });
  const drawer = page.getByRole('dialog');

  await page.goto('/skills');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Skills & Plugins' })).toBeVisible();
  const before: Plugin[] = (await (await page.request.get('/api/v1/state')).json()).hostPlugins;
  expect((await report(page.request, [...before, light, heavy])).ok()).toBe(true);
  try {
    await page.reload();
    await page.getByRole('button', { name: /^Plugins/ }).click();
    const lightRow = page.getByTestId('plugin-row').filter({ hasText: light.name });
    const heavyRow = page.getByTestId('plugin-row').filter({ hasText: heavy.name });
    await expect(lightRow).toContainText('light');
    await expect(lightRow).toContainText('1 skill');
    await expect(lightRow).toContainText('All agents');
    await expect(heavyRow).toContainText('heavy');
    await expect(heavyRow).toContainText('hooks: SessionStart');
    await expect(heavyRow).toContainText('No access yet');
    await expect(heavyRow.getByRole('switch', { name: /Available to all/ })).toHaveCount(0);

    const global = lightRow.getByRole('switch', { name: `Available to all agents: ${light.name}` });
    // Controlled by the saved row, so the switch flips once the PATCH is back.
    await global.click();
    await expect(global).not.toBeChecked();
    await expect(lightRow).toContainText('No access yet');
    await global.click();
    await expect(global).toBeChecked();
    await expect(lightRow).toContainText('All agents');

    await heavyRow.getByRole('button', { name: 'Access' }).click();
    await drawer
      .getByRole('group', { name: 'Departments' })
      .getByRole('button', {
        name: 'Engineering',
        exact: true,
      })
      .click();
    await drawer.getByRole('button', { name: 'Save' }).click();
    await expect(drawer).toBeHidden();
    await expect(heavyRow).toContainText('Engineering');

    // A new developer joins Engineering: it inherits both plugins.
    await page.goto('/agents');
    await page.getByRole('button', { name: 'New agent' }).click();
    const lightSwitch = drawer.getByRole('switch', { name: `Use plugin ${light.name}` });
    const heavySwitch = drawer.getByRole('switch', { name: `Use plugin ${heavy.name}` });
    await expect(lightSwitch).toBeChecked();
    await expect(heavySwitch).toBeChecked();
    await expect(drawer.getByTestId('agent-plugin').filter({ hasText: heavy.name })).toContainText(
      'from department',
    );
    await lightSwitch.uncheck();
    await expect(lightSwitch).not.toBeChecked();
    await drawer.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    expect((await report(page.request, before)).ok()).toBe(true);
  }
});
