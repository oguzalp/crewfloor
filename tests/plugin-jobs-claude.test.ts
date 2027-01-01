import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runPluginJob } from '../apps/runner/src/plugin-jobs';

/**
 * Plugin steps (#4) with the real Claude Code and a list in a local Git repository. Opt-in, since it
 * depends on the installed version: `CLAUDE_PLUGIN_TEST=1 pnpm exec vitest run tests/plugin-jobs-claude.test.ts`.
 * It uses its own empty Claude config, and needs no sign-in.
 */
describe.skipIf(!process.env.CLAUDE_PLUGIN_TEST)('plugin steps with Claude Code', () => {
  let dir: string;
  const address = 'https://plugins.example.test/team.git';
  const write = async (file: string, content: object) => {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), JSON.stringify(content));
  };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: path.join(dir, 'list'),
      stdio: 'pipe',
    });
  const release = async (version: string) => {
    await write('list/hello/.claude-plugin/plugin.json', { name: 'hello', version });
    git('add', '-A');
    git('commit', '-qm', version);
  };
  const job = async (body: object) => {
    const answer = await runPluginJob(body);
    if ('error' in answer) throw new Error(answer.error);
    return answer.result as any;
  };
  const pluginId = 'hello@team-list';

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-claude-'));
    await write('config/settings.json', {});
    await write('list/.claude-plugin/marketplace.json', {
      name: 'team-list',
      owner: { name: 'Ann' },
      plugins: [{ name: 'hello', source: './hello', description: 'Says hi' }],
    });
    await write('list/hello/hooks/hooks.json', {
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] },
    });
    git('init', '-q');
    await release('1.0.0');
    vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(dir, 'config'));
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', `url.${path.join(dir, 'list')}.insteadOf`);
    vi.stubEnv('GIT_CONFIG_VALUE_0', address);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  });

  it('adds a list, installs from it, updates and removes', { timeout: 120_000 }, async () => {
    expect(await job({ op: 'add-list', source: address })).toMatchObject({ name: 'team-list' });
    const found = await job({ op: 'search', query: 'hello' });
    expect(found.plugins.map((p: any) => p.id)).toContain(pluginId);
    const { preview } = await job({ op: 'inspect', pluginId });
    expect(preview).toMatchObject({ version: '1.0.0', runs: ['echo hi'] });
    const installed = await job({ op: 'install', pluginId, seen: preview.seen });
    expect(installed.report.plugins).toMatchObject([{ name: 'hello', version: '1.0.0' }]);

    await release('1.1.0');
    const newer = (await job({ op: 'inspect', pluginId })).preview;
    expect(newer.version).toBe('1.1.0');
    const updated = await job({ op: 'update', pluginId, seen: newer.seen });
    expect(updated.report.plugins).toMatchObject([{ version: '1.1.0' }]);
    expect((await job({ op: 'uninstall', pluginId })).report.plugins).toEqual([]);
  });
});
