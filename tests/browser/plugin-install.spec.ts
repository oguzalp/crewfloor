import fs from 'node:fs';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { signIn } from './sign-in';

const env = fs.readFileSync('.env', 'utf8');
const runnerToken = process.env.RUNNER_TOKEN || /^RUNNER_TOKEN=(.*)$/m.exec(env)?.[1] || '';
const headers = { Authorization: `Bearer ${runnerToken}` };
const empty = { skills: [], agents: [], commands: [], hooks: [], mcpServers: [] };
type Plugin = Record<string, any>;

/** The spec plays the runner, as the e2e stack has none: one plugin, one list, one newer version. */
function playRunner(request: APIRequestContext, name: string, before: Plugin[]) {
  const id = `${name}@claude-plugins-official`;
  const contents = { ...empty, mcpServers: ['browser'] };
  const entry = (version: string) => ({
    name,
    marketplace: 'claude-plugins-official',
    version,
    path: `/fixture/${name}/${version}`,
    contents,
  });
  const kept = before
    .filter((p) => p.installed)
    .map(({ name, marketplace, version, path, contents }) => ({
      name,
      marketplace,
      version,
      path,
      contents,
    }));
  let mine: Plugin[] = [];
  let newest = '1.0.0';
  const report = (extra: object = {}) => ({ plugins: [...kept, ...mine], errors: [], ...extra });
  const answers: Record<string, (job: Plugin) => object> = {
    search: ({ query }) => {
      const found = name.includes(query) && !mine.length;
      const match = {
        id,
        name,
        marketplace: 'claude-plugins-official',
        description: 'Opens web pages and takes screenshots.',
        installed: false,
      };
      const lists = ['claude-plugins-official'];
      return { result: { op: 'search', plugins: found ? [match] : [], total: +found, lists } };
    },
    'add-list': () => ({ error: 'Repository not found' }),
    inspect: () => ({
      result: {
        op: 'inspect',
        preview: {
          id,
          version: newest,
          description: 'Opens web pages and takes screenshots.',
          author: 'Microsoft',
          contents,
          runs: ['npx @playwright/mcp@latest'],
          seen: { digest: 'a'.repeat(64) },
        },
      },
    }),
    install: () => ((mine = [entry(newest)]), changed('install')),
    update: () => ((mine = [entry(newest)]), changed('update')),
    uninstall: () => ((mine = []), changed('uninstall')),
  };
  const changed = (op: string) => ({ result: { op, pluginId: id, report: report() } });
  const send = (path: string, data: object) =>
    request.post(`/api/v1/runner/${path}`, { headers, data });
  const beat = () =>
    send('heartbeat', { protocolVersion: 1, providers: {}, activeRunIds: [], connections: {} });
  let stopped = false;
  const work = (async () => {
    for (let turn = 0; !stopped; turn++) {
      if (turn % 20 === 0) await beat();
      const commands = await (await request.get('/api/v1/runner/commands', { headers })).json();
      for (const c of commands.filter((x: Plugin) => x.type === 'plugin.job')) {
        await send(`commands/${c.id}/ack`, {});
        await send(`plugin-jobs/${c.id}`, answers[c.payload.op](c.payload));
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  })();
  return {
    release: async (version: string) => {
      newest = version;
      await send('plugins', report({ latest: { [id]: version } }));
    },
    stop: async () => {
      stopped = true;
      await work;
      mine = [];
      await send('plugins', report());
    },
  };
}

test('install a plugin for one department, update it and remove it (#4)', async ({ page }) => {
  test.setTimeout(90_000);
  const shot = async (name: string) => {
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` });
  };
  const name = `browser-${Date.now().toString(36)}`;
  const dialog = page.getByRole('dialog');
  await page.goto('/skills');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Skills & Plugins' })).toBeVisible();
  const state = await (await page.request.get('/api/v1/state')).json();
  const runner = playRunner(page.request, name, state.hostPlugins);
  try {
    await page.getByRole('button', { name: /^Plugins/ }).click();
    await page.getByRole('button', { name: 'Install plugin' }).click();
    const search = dialog.getByLabel('Search by name or what it does');
    await expect(search).toBeFocused();
    await expect(dialog.getByTestId('plugin-match')).toContainText(name, { timeout: 15_000 });
    await shot('plugin-search');

    await search.fill('nothing like this');
    await expect(dialog.getByText('No plugin matches.')).toBeVisible();
    await dialog.getByLabel('Git repository of a plugin list').fill('ann/missing');
    await dialog.getByRole('button', { name: 'Add list' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Repository not found');

    await search.fill(name);
    await dialog.getByRole('button', { name: `Choose ${name}` }).click();
    await expect(dialog.getByRole('note')).toContainText('runs programs on the runner machine');
    await expect(dialog).toContainText("Microsoft, in Anthropic's official list");
    await expect(dialog).toContainText('npx @playwright/mcp@latest');
    await expect(dialog.getByRole('switch', { name: 'All agents' })).toHaveCount(0);
    await dialog
      .getByRole('group', { name: 'Departments' })
      .getByRole('button', { name: 'Engineering', exact: true })
      .click();
    await shot('plugin-detail');
    await dialog.getByRole('button', { name: `Install ${name}` }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByTestId('plugin-row').filter({ hasText: name });
    await expect(row).toContainText('Engineering');
    await shot('plugin-installed');

    await runner.release('1.1.0');
    await row.getByRole('button', { name: `Update ${name} to 1.1.0` }).click({ timeout: 15_000 });
    await expect(dialog.getByRole('note')).toBeVisible();
    await expect(dialog).not.toContainText('Who can use it');
    await dialog.getByRole('button', { name: `Update ${name}` }).click();
    await expect(row).toContainText('v1.1.0');
    await expect(row).toContainText('Engineering');
    await expect(row.getByRole('button', { name: /^Update/ })).toHaveCount(0);

    await row.getByRole('button', { name: `Remove ${name}` }).click();
    await expect(dialog).toContainText(`Used by Engineering.`);
    await shot('plugin-remove');
    await dialog.getByRole('button', { name: `Remove ${name}` }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await runner.stop();
  }
});
