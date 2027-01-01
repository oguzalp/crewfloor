import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginListSourceSchema } from '../packages/shared/src/index';

// Plugin steps of the runner (#4) against a stand-in `claude`.
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-plugin-jobs-'));
const config = path.join(dir, 'config');
const callsFile = path.join(dir, 'calls');
const catalogFile = path.join(dir, 'catalog.json');
const folder = (name: string) => path.join(dir, 'source', name);
const write = async (file: string, content: unknown) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
};
const sha = 'c'.repeat(64);
const catalog = {
  'browser@official': {
    version: '1.0.0',
    folder: folder('browser'),
    uses: 5,
    description: 'Web pages',
  },
  'writer@official': {
    version: '2.0.0',
    folder: folder('writer'),
    uses: 9,
    description: 'Browser tests in words',
  },
  'made@team': {
    version: '1',
    folder: folder('writer'),
    uses: 0,
    description: 'Made here',
    command: 'make plugin',
    sha256: sha,
  },
  'bad_name@team': { version: '1', folder: folder('writer'), uses: 99, description: 'Browser' },
};
const calls = async () =>
  (await fs.readFile(callsFile, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { args: string[]; real: boolean; inSession: boolean });
/** Changes on the real config, without the preview ones and list refreshes. */
const changes = async () =>
  (await calls()).filter((c) => c.real && /^(install|update|uninstall)$/.test(c.args[0]));

await write(path.join(dir, 'bin/claude'), '');
await fs.copyFile(
  new URL('./fixtures/claude-plugin.mjs', import.meta.url),
  path.join(dir, 'bin/claude'),
);
await fs.chmod(path.join(dir, 'bin/claude'), 0o755);
vi.stubEnv('PATH', `${path.join(dir, 'bin')}:${process.env.PATH}`);
vi.stubEnv('CLAUDE_CONFIG_DIR', config);
vi.stubEnv('CLAUDE_REAL_CONFIG', config);
vi.stubEnv('CLAUDE_CATALOG', catalogFile);
vi.stubEnv('CLAUDE_CALLS', callsFile);
vi.stubEnv('CLAUDECODE', '1');

let runPluginJob: (job: unknown) => Promise<any>;
let pluginUpdates: () => Promise<any>;
beforeEach(async () => {
  for (const part of ['config', 'source', 'calls'])
    await fs.rm(path.join(dir, part), { recursive: true, force: true });
  await fs.mkdir(config);
  await write(catalogFile, catalog);
  await write(path.join(folder('browser'), '.claude-plugin/plugin.json'), {
    name: 'browser',
    description: 'Opens web pages',
    author: { name: 'Ann' },
  });
  await write(path.join(folder('browser'), '.mcp.json'), {
    mcpServers: {
      web: { command: 'npx', args: ['web-mcp'], env: { KEY: 'plain-value' } },
      remote: {
        type: 'http',
        url: 'https://mcp.example.com',
        headers: { 'X-Team': 'header-value' },
      },
    },
  });
  await write(path.join(folder('browser'), 'hooks/hooks.json'), {
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] },
  });
  await write(path.join(folder('writer'), 'skills/draft/SKILL.md'), '---\nname: draft\n---\nx');
  // A new module has no cached list from the test before.
  vi.resetModules();
  ({ runPluginJob, pluginUpdates } = await import('../apps/runner/src/plugin-jobs'));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});
const inspect = async (pluginId: string) =>
  (await runPluginJob({ op: 'inspect', pluginId })).result.preview;

describe('plugin search', () => {
  it('puts a match in the name first and leaves out names the app cannot store', async () => {
    const { result } = await runPluginJob({ op: 'search', query: 'Browser' });
    expect(result.plugins.map((p: any) => p.id)).toEqual(['browser@official', 'writer@official']);
    expect(result).toMatchObject({ total: 2, lists: ['official', 'team'] });
  });
  it('lists the most used first without a query, and names installed ones', async () => {
    const { seen } = await inspect('browser@official');
    await runPluginJob({ op: 'install', pluginId: 'browser@official', seen });
    const { result } = await runPluginJob({ op: 'search', query: '' });
    expect(result.plugins.map((p: any) => [p.name, p.installed])).toEqual([
      ['writer', false],
      ['browser', true],
      ['made', false],
    ]);
  });
});

describe('looking at a plugin', () => {
  it('shows what it brings and runs, without installing it or sending variables', async () => {
    const preview = await inspect('browser@official');
    expect(preview).toMatchObject({
      version: '1.0.0',
      description: 'Opens web pages',
      author: 'Ann',
      contents: { hooks: ['Stop'], mcpServers: ['web', 'remote'] },
      runs: ['echo done', 'npx web-mcp', 'https://mcp.example.com'],
    });
    expect(JSON.stringify(preview)).not.toMatch(/plain-value|header-value/);
    expect(await changes()).toEqual([]);
    expect((await calls()).every((c) => !c.inSession)).toBe(true);
  });
  it('shows the command of a plugin that a command makes, and does not run it', async () => {
    expect(await inspect('made@team')).toMatchObject({
      contents: null,
      description: 'Made here',
      runs: ['make plugin'],
      seen: { commandSha256: sha },
    });
  });
  it('leaves no temporary config behind', async () => {
    const left = async () =>
      (await fs.readdir(os.tmpdir())).filter((x) => /^crewfloor-plugin-(?!jobs)/.test(x));
    const before = await left();
    await inspect('browser@official');
    await runPluginJob({ op: 'inspect', pluginId: 'nothing@official' });
    expect(await left()).toEqual(before);
  });
});

describe('changing plugins', () => {
  it('installs what the person saw and reports the installed set', async () => {
    const { seen } = await inspect('browser@official');
    const { result } = await runPluginJob({ op: 'install', pluginId: 'browser@official', seen });
    expect(result.report.plugins).toMatchObject([{ name: 'browser', version: '1.0.0' }]);
  });
  it('stops when the plugin changed after the person looked at it', async () => {
    const { seen } = await inspect('browser@official');
    await write(path.join(folder('browser'), 'hooks/hooks.json'), { hooks: { Stop: [] } });
    const answer = await runPluginJob({ op: 'install', pluginId: 'browser@official', seen });
    expect(answer.error).toContain('changed since you looked at it');
    expect(await changes()).toEqual([]);
  });
  it('accepts exactly the command that was shown, never every command', async () => {
    const job = { op: 'install', pluginId: 'made@team' };
    const other = await runPluginJob({ ...job, seen: { commandSha256: 'd'.repeat(64) } });
    expect(other.error).toContain('changed since you looked at it');
    const { result } = await runPluginJob({ ...job, seen: { commandSha256: sha } });
    expect(result.report.plugins).toMatchObject([{ name: 'made' }]);
    expect((await changes()).map((c) => c.args)).toEqual([
      ['install', 'made@team', '--accept-command', sha, '--json'],
    ]);
  });
  it('finds a newer version without updating, then updates and removes', async () => {
    const { seen } = await inspect('browser@official');
    await runPluginJob({ op: 'install', pluginId: 'browser@official', seen });
    catalog['browser@official'].version = '1.1.0';
    await write(catalogFile, catalog);
    catalog['browser@official'].version = '1.0.0';
    const check = await pluginUpdates();
    expect(check.latest).toEqual({ 'browser@official': '1.1.0' });
    expect(check.plugins).toMatchObject([{ version: '1.0.0' }]);

    const next = (await inspect('browser@official')).seen;
    const updated = await runPluginJob({ op: 'update', pluginId: 'browser@official', seen: next });
    expect(updated.result.report.plugins).toMatchObject([{ version: '1.1.0' }]);
    const removed = await runPluginJob({ op: 'uninstall', pluginId: 'browser@official' });
    expect(removed.result.report.plugins).toEqual([]);
  });
  it('says which plugin could not be checked for an update and goes on', async () => {
    const { seen } = await inspect('browser@official');
    await runPluginJob({ op: 'install', pluginId: 'browser@official', seen });
    await write(catalogFile, {});
    const check = await pluginUpdates();
    expect(check.errors[0]).toContain('No update check for browser@official');
    expect(check.plugins).toHaveLength(1);
  });
});

describe('plugin lists and failures', () => {
  it('adds a list and gives the reason of a failure without its secret', async () => {
    const added = await runPluginJob({ op: 'add-list', source: 'ann/plugins' });
    expect(added.result).toEqual({ op: 'add-list', name: 'team' });
    const failed = await runPluginJob({ op: 'add-list', source: 'ann/broken' });
    expect(failed.error).toContain('Repository not found');
    expect(failed.error).not.toContain('ghp_');
  });
  it('says so when Claude Code is missing', async () => {
    const full = process.env.PATH;
    vi.stubEnv('PATH', path.join(dir, 'empty'));
    const answer = await runPluginJob({ op: 'search', query: '' });
    vi.stubEnv('PATH', full);
    expect(answer.error).toBe('Claude Code is not installed on the runner machine');
  });
  it.each([
    '-y/x',
    '--scope',
    'file:///etc',
    'http://a.b/c',
    'https://me:key@a.b/c',
    '/etc',
    '../x/y',
  ])('refuses %s as a list', (source) =>
    expect(pluginListSourceSchema.safeParse(source).success).toBe(false),
  );
  it.each(['ann/plugins', 'https://git.example.com/ann/plugins.git'])(
    'takes %s as a list',
    (source) => expect(pluginListSourceSchema.safeParse(source).success).toBe(true),
  );
  it('refuses a plugin id that could be read as a flag', async () => {
    const answer = await runPluginJob({ op: 'uninstall', pluginId: '--all@x' });
    expect(answer.error).toBe('Not a plugin id');
    expect(await calls()).toEqual([]);
  });
});
