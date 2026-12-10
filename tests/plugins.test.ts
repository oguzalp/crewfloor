import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installedPlugins, pluginContents, pluginReport } from '../apps/runner/src/plugins';
import { pluginMcpServers } from '../apps/runner/src/plugin-mcp';
import { isHeavyPlugin } from '../packages/shared/src/index';

let root: string;
const write = async (file: string, content: unknown) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
};
const skill = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\nSecret body text`;
const cache = (...parts: string[]) => path.join(root, 'cache', ...parts);

// Layouts seen in Claude Code 2.1.333's plugin cache.
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-plugins-'));
  const light = cache('official', 'writer', '1.0.0');
  await write(path.join(light, '.claude-plugin/plugin.json'), { name: 'writer', version: '1.0.0' });
  await write(path.join(light, 'skills/draft/SKILL.md'), skill('draft', 'Drafts prose'));
  await write(path.join(light, 'agents/editor.md'), '# Editor');
  await write(path.join(light, 'commands/polish.md'), '# Polish');
  const hooks = cache('caveman', 'caveman', 'abc');
  await write(path.join(hooks, '.claude-plugin/plugin.json'), {
    name: 'caveman',
    hooks: { SessionStart: [], UserPromptSubmit: [] },
    skills: ['./extra/'],
  });
  await write(path.join(hooks, 'extra/grunt/SKILL.md'), skill('grunt', 'Short words'));
  await write(path.join(hooks, 'hooks/hooks.json'), { description: 'x', hooks: { Stop: [] } });
  const mcp = cache('dotmack', 'mem', '13.9.3');
  await write(path.join(mcp, '.mcp.json'), { mcpServers: { 'mem-search': { command: 'node' } } });
  await write(path.join(mcp, '.claude-plugin/plugin.json'), {
    name: 'mem',
    commands: { remember: { source: './cmd.md' } },
    agents: '../../outside.md',
  });
  await write(path.join(root, 'installed_plugins.json'), {
    version: 2,
    plugins: {
      'writer@official': [{ scope: 'user', installPath: light, version: '1.0.0' }],
      'caveman@caveman': [{ scope: 'user', installPath: hooks, version: 'abc' }],
      'mem@dotmack': [{ scope: 'user', installPath: mcp, version: '13.9.3' }],
      'local-only@official': [{ scope: 'project', installPath: light, projectPath: '/p' }],
      'bad_name@official': [{ scope: 'user', installPath: light }],
      'escape@official': [{ scope: 'user', installPath: os.tmpdir() }],
    },
  });
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

describe('host plugin discovery (#144)', () => {
  it('reads what a light plugin carries: skill front matter, subagents and commands', async () => {
    const contents = await pluginContents(cache('official', 'writer', '1.0.0'));
    expect(contents).toEqual({
      skills: [{ name: 'draft', description: 'Drafts prose' }],
      agents: ['editor'],
      commands: ['polish'],
      hooks: [],
      mcpServers: [],
    });
    expect(isHeavyPlugin(contents)).toBe(false);
    expect(JSON.stringify(contents)).not.toContain('Secret body');
  });

  it('merges hook files with inline hooks and adds manifest skill folders', async () => {
    const contents = await pluginContents(cache('caveman', 'caveman', 'abc'));
    expect(contents.hooks.sort()).toEqual(['SessionStart', 'Stop', 'UserPromptSubmit']);
    expect(contents.skills.map((s) => s.name)).toEqual(['grunt']);
    expect(isHeavyPlugin(contents)).toBe(true);
  });

  it('names MCP servers and command maps, ignoring paths outside the plugin', async () => {
    const contents = await pluginContents(cache('dotmack', 'mem', '13.9.3'));
    expect(contents).toMatchObject({
      mcpServers: ['mem-search'],
      commands: ['remember'],
      agents: [],
    });
    expect(isHeavyPlugin(contents)).toBe(true);
  });

  it('reports user-scope installs and names the ones it skipped', async () => {
    const report = await pluginReport(root);
    expect(report.plugins!.map((p) => `${p.name}@${p.marketplace}`).sort()).toEqual([
      'caveman@caveman',
      'mem@dotmack',
      'writer@official',
    ]);
    expect(report.plugins!.find((p) => p.name === 'writer')).toMatchObject({
      version: '1.0.0',
      path: cache('official', 'writer', '1.0.0'),
    });
    expect(report.errors).toHaveLength(2);
    expect(report.errors.join('\n')).toContain('Skipped bad_name@official');
    expect(report.errors.join('\n')).toContain('Skipped escape@official');
  });

  it('reports nothing without a registry, and null when it cannot be read', async () => {
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-plugins-none-'));
    expect(await pluginReport(empty)).toEqual({ plugins: [], errors: [] });
    await write(path.join(empty, 'installed_plugins.json'), '{"token":"sk-secret-1234567890"');
    const broken = await pluginReport(empty);
    expect(broken.plugins).toBeNull();
    expect(broken.errors[0]).toContain('Plugins could not be read');
    expect(broken.errors[0]).not.toContain('sk-secret');
    await write(path.join(empty, 'installed_plugins.json'), { plugins: [] });
    expect((await pluginReport(empty)).errors[0]).toContain('unknown format');
    await fs.rm(empty, { recursive: true, force: true });
  });

  it('keeps only plugin folders that still exist under the plugins root at run start', async () => {
    const writer = cache('official', 'writer', '1.0.0');
    const { usable, missing } = await installedPlugins(
      [
        { name: 'writer', path: writer },
        { name: 'gone', path: cache('official', 'gone', '1.0.0') },
        { name: 'outside', path: os.tmpdir() },
      ],
      root,
    );
    expect(usable).toEqual([{ name: 'writer', path: await fs.realpath(writer) }]);
    expect(missing).toEqual(['gone', 'outside']);
  });
});

describe('plugin MCP servers in agent runs (#159)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const plugin = (name: string) => ({ name, path: cache('m', name, '1.0.0') });

  it('reads root, manifest file, inline and array shapes; a later name wins', async () => {
    const dir = plugin('tools').path;
    await write(path.join(dir, '.mcp.json'), {
      mcpServers: { store: { command: '${CLAUDE_PLUGIN_ROOT}/bin/store', args: ['--x'] } },
    });
    await write(path.join(dir, 'more.json'), {
      store: { command: 'replaced' },
      web: { type: 'http', url: 'https://w.example/${WEB_PATH:-mcp}' },
    });
    await write(path.join(dir, '.claude-plugin/plugin.json'), {
      name: 'tools',
      mcpServers: [
        './more.json',
        { cache: { command: 'c', env: { DIR: '${CLAUDE_PLUGIN_DATA}' } } },
        '../../escape.json',
      ],
    });
    const { servers, skipped } = await pluginMcpServers([plugin('tools')], new Set(), root);
    expect(servers).toEqual({
      plugin_tools_store: { type: 'stdio', command: 'replaced' },
      plugin_tools_web: { type: 'http', url: 'https://w.example/mcp' },
      plugin_tools_cache: {
        type: 'stdio',
        command: 'c',
        env: { DIR: path.join(root, 'data', 'tools-inline') },
      },
    });
    await expect(fs.stat(path.join(root, 'data', 'tools-inline'))).resolves.toBeTruthy();
    expect(skipped).toEqual([
      'Plugin tools MCP server ../../escape.json was not started: the file is outside the plugin',
    ]);
  });

  it('resolves the plugin root and host variables, and skips what it cannot start', async () => {
    vi.stubEnv('CREWFLOOR_PLUGIN_TEST_VAR', 'host-value');
    vi.stubEnv('RUNNER_TOKEN', 'runner-secret');
    const dir = plugin('odd').path;
    await write(path.join(dir, '.claude-plugin/plugin.json'), {
      name: 'odd',
      mcpServers: [
        {
          ok: { command: '${CLAUDE_PLUGIN_ROOT}/s', args: ['${CREWFLOOR_PLUGIN_TEST_VAR}'] },
          secret: { command: 's', env: { T: '${RUNNER_TOKEN:-x}' } },
          keychain: { command: 's', env: { K: '${user_config.api_key}' } },
          unknown: { command: 's', args: ['${CREWFLOOR_PLUGIN_UNSET_VAR}'] },
          granted: { command: 's' },
          broken: { args: [] },
        },
        './server.mcpb',
      ],
    });
    const { servers, skipped } = await pluginMcpServers(
      [plugin('odd')],
      new Set(['plugin_odd_granted']),
      root,
    );
    expect(servers).toEqual({
      plugin_odd_ok: { type: 'stdio', command: `${dir}/s`, args: ['host-value'] },
    });
    const reason = (server: string) =>
      skipped.find((m) => m.startsWith(`Plugin odd MCP server ${server} was not started: `));
    expect(reason('./server.mcpb')).toContain('MCP bundles are not supported');
    expect(reason('secret')).toContain('RUNNER_TOKEN is a Crewfloor secret');
    expect(reason('keychain')).toContain('user configuration');
    expect(reason('unknown')).toContain('variable CREWFLOOR_PLUGIN_UNSET_VAR is not set');
    expect(reason('granted')).toContain('a granted MCP server has the same name');
    expect(reason('broken')).toContain('it has no command');
    expect(skipped).toHaveLength(6);
    expect(skipped.join('\n')).not.toContain('runner-secret');
  });

  it('names a plugin whose MCP config cannot be read', async () => {
    const dir = plugin('bad').path;
    await write(path.join(dir, '.mcp.json'), '{"token":"sk-secret-1234567890"');
    const { servers, skipped } = await pluginMcpServers([plugin('bad')], new Set(), root);
    expect(servers).toEqual({});
    expect(skipped).toEqual([
      'Plugin bad MCP server * was not started: .mcp.json is not valid JSON',
    ]);
  });
});
