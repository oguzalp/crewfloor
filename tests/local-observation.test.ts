import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  configureGlobalHooks,
  localProviders,
  normalizeHook,
} from '../apps/runner/src/local-observation';
import { runnerConfig } from '../apps/runner/src/config';
let temp: string;
const original = runnerConfig.state;
beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'local-observation-'));
  runnerConfig.state = temp;
});
afterAll(async () => {
  runnerConfig.state = original;
  await fs.rm(temp, { recursive: true, force: true });
});

describe('local agent observation', () => {
  it.each(localProviders)(
    'merges, deduplicates, backs up and removes only our %s hooks',
    async (provider) => {
      const file = path.join(temp, provider, 'hooks.json');
      await fs.mkdir(path.dirname(file));
      const existing = {
        permissions: { deny: ['Bash(rm *)'] },
        hooks: { Stop: [{ hooks: [{ command: 'existing-command', type: 'command' }] }] },
      };
      await fs.writeFile(file, JSON.stringify(existing));
      await configureGlobalHooks(provider, true, file);
      const first = await fs.readFile(file, 'utf8');
      await configureGlobalHooks(provider, true, file);
      expect(await fs.readFile(file, 'utf8')).toBe(first);
      expect(JSON.parse(first).permissions).toEqual(existing.permissions);
      const backups = (await fs.readdir(path.dirname(file))).filter((f) => f.includes('backup'));
      expect(backups).toHaveLength(1);
      expect(await fs.readFile(path.join(path.dirname(file), backups[0]), 'utf8')).toBe(
        JSON.stringify(existing),
      );
      await configureGlobalHooks(provider, false, file);
      expect(JSON.parse(await fs.readFile(file, 'utf8')).hooks).toEqual(existing.hooks);
    },
  );
  it('rejects malformed and symlinked settings without replacing them', async () => {
    const file = path.join(temp, 'bad.json');
    await fs.writeFile(file, 'broken');
    await expect(configureGlobalHooks('claude', true, file)).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('broken');
    const link = path.join(temp, 'link.json');
    await fs.symlink(file, link);
    await expect(configureGlobalHooks('claude', true, link)).rejects.toThrow('symlink');
  });
  it.each(['claude', 'codex'] as const)(
    '%s observes outside registered projects and treats Stop as idle',
    (provider) => {
      const base = { session_id: 'root', cwd: '/some/other/project' };
      expect(normalizeHook(provider, { ...base, hook_event_name: 'SessionStart' })?.status).toBe(
        'idle',
      );
      expect(
        normalizeHook(provider, { ...base, hook_event_name: 'UserPromptSubmit' })?.status,
      ).toBe('running');
      expect(
        normalizeHook(provider, { ...base, hook_event_name: 'PermissionRequest' })?.status,
      ).toBe('waiting_approval');
      expect(
        normalizeHook(provider, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Read' })
          ?.activity,
      ).toBe('Finished Read');
      expect(normalizeHook(provider, { ...base, hook_event_name: 'Stop' })?.status).toBe('idle');
      expect(normalizeHook(provider, { ...base, hook_event_name: 'SessionEnd' })?.status).toBe(
        'unknown',
      );
      expect(
        normalizeHook(provider, { ...base, hook_event_name: 'SubagentStart', agent_id: 'child' }),
      ).toMatchObject({ nativeId: 'child', parentId: 'root' });
    },
  );
  it('keeps redacted Claude assistant output only on response-boundary events', () => {
    const base = { session_id: 'root', cwd: '/some/project' };
    expect(
      normalizeHook('claude', {
        ...base,
        hook_event_name: 'Stop',
        last_assistant_message: 'Finished with api_key=super-secret-value',
      }),
    ).toMatchObject({ message: 'Finished with api_key=[REDACTED]' });
    expect(
      normalizeHook('claude', {
        ...base,
        hook_event_name: 'PreToolUse',
        last_assistant_message: 'must not be collected',
      }),
    ).not.toHaveProperty('message');
    expect(
      normalizeHook('codex', {
        ...base,
        hook_event_name: 'Stop',
        last_assistant_message: 'unsupported provider field',
      }),
    ).not.toHaveProperty('message');
  });
  it('normalizes Cursor identity, tools, interruption, and explicit children', () => {
    const base = { conversation_id: 'cursor-root', workspace_roots: ['/outside/projects'] };
    expect(
      normalizeHook('cursor', { ...base, hook_event_name: 'preToolUse', tool_name: 'Shell' }),
    ).toMatchObject({
      nativeId: 'cursor-root',
      status: 'running',
      activity: 'Using Shell',
      path: '/outside/projects',
    });
    expect(
      normalizeHook('cursor', { ...base, hook_event_name: 'stop', status: 'aborted' })?.status,
    ).toBe('interrupted');
    expect(
      normalizeHook('cursor', {
        ...base,
        hook_event_name: 'subagentStart',
        subagent_id: 'child',
        parent_conversation_id: 'parent',
      }),
    ).toMatchObject({ nativeId: 'child', parentId: 'parent' });
    // No fabricated child IDs or completion when a provider omits its identifier.
    expect(normalizeHook('cursor', { ...base, hook_event_name: 'subagentStop' })).toBeNull();
    expect(normalizeHook('cursor', { ...base, hook_event_name: 'unrecognized' })).toBeNull();
  });
  it('helper records metadata only, returns no permission decision, and honors disabled monitoring', async () => {
    const hooks = path.join(temp, 'hooks');
    await fs.writeFile(path.join(temp, 'local-observation.json'), JSON.stringify({ cursor: true }));
    const invoke = () =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(process.execPath, [
          path.resolve('apps/runner/src/hook.mjs'),
          hooks,
          'cursor',
          'global',
        ]);
        let output = '';
        child.stdout.on('data', (d) => (output += d));
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0 ? resolve(output) : reject(new Error(`exit ${code}`)),
        );
        child.stdin.end(
          JSON.stringify({
            hook_event_name: 'postToolUse',
            conversation_id: 'root',
            cwd: '/outside',
            tool_name: 'Shell',
            tool_input: { command: 'SECRET' },
            prompt: 'PRIVATE',
            tool_output: 'SECRET',
            user_email: 'private@example.invalid',
          }),
        );
      });
    expect(await invoke()).toBe('{}');
    const files = await fs.readdir(hooks);
    expect(files).toHaveLength(1);
    const item = await fs.readFile(path.join(hooks, files[0]), 'utf8');
    expect(item).not.toMatch(/SECRET|PRIVATE|private@example/);
    expect(JSON.parse(item).data.tool_name).toBe('Shell');
    await fs.writeFile(
      path.join(temp, 'local-observation.json'),
      JSON.stringify({ cursor: false }),
    );
    await invoke();
    expect(await fs.readdir(hooks)).toHaveLength(1);
  });
});
