import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  backup,
  listBackups,
  recordMaintenance,
  restore,
  type MaintenanceDeps,
} from '../apps/runner/src/maintenance';

let root: string;
const good = 'crewfloor-2026-11-25T10-00-00-000Z.sql';
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-maint-'));
  await fs.mkdir(path.join(root, 'backups'));
  await fs.writeFile(path.join(root, 'backups', good), '-- dump');
  await fs.writeFile(path.join(root, 'backups', 'notes.txt'), 'x');
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

type Call = { bin: string; args: string[]; env?: NodeJS.ProcessEnv };
function setup(
  fail: (args: string[]) => boolean = () => false,
  over: Partial<MaintenanceDeps> = {},
) {
  const calls: Call[] = [];
  const paused: boolean[] = [];
  const deps: MaintenanceDeps = {
    root,
    activeRuns: () => 0,
    drain: async () => true,
    setPaused: (p) => paused.push(p),
    spawn: (bin, args, options) => {
      calls.push({ bin, args, env: options.env });
      if (fail(args)) return { status: 1, stdout: '', stderr: 'Error: docker exited 3\n' };
      return { status: 0, stdout: args.includes('ps') ? 'db\napi\nworker\nweb\n' : '', stderr: '' };
    },
    ...over,
  };
  const compose = (verb: string) =>
    calls.some((c) => c.args[0] === 'compose' && c.args[1] === verb);
  return { deps, calls, paused, compose };
}

describe('runner restore', () => {
  it('rejects bad names and paths before touching services', async () => {
    const { deps, calls } = setup();
    for (const file of ['../.env', '/etc/passwd', 'crewfloor-x.sql/../a', 'notes.txt', 42])
      await expect(restore(file, deps)).rejects.toThrow('Invalid backup file name');
    await expect(restore('crewfloor-missing.sql', deps)).rejects.toThrow('Backup not found');
    expect(calls).toEqual([]);
  });

  it('refuses while runs are active', async () => {
    const { deps, calls } = setup(undefined, { activeRuns: () => 1 });
    await expect(restore(good, deps)).rejects.toThrow('active runs');
    expect(calls).toEqual([]);
  });

  it('refuses outside the Docker stack', async () => {
    const { deps, compose } = setup(undefined, {
      spawn: () => ({ status: 0, stdout: 'db\n', stderr: '' }),
    });
    await expect(restore(good, deps)).rejects.toThrow('needs the Docker stack');
    expect(compose('stop')).toBe(false);
  });

  it('refuses when the outbox does not drain', async () => {
    const { deps, compose, paused } = setup(undefined, { drain: async () => false });
    await expect(restore(good, deps)).rejects.toThrow('could not deliver pending events');
    expect(compose('stop')).toBe(false);
    expect(paused).toEqual([true, false]);
  });

  it('restores with its own PID and restarts services', async () => {
    const { deps, calls, paused } = setup();
    await restore(good, deps);
    const script = calls.find((c) => c.args[0] === 'scripts/local.mjs')!;
    expect(script.args).toEqual([
      'scripts/local.mjs',
      'restore',
      path.join(root, 'backups', good),
      '--confirm',
    ]);
    expect(script.env?.CREWFLOOR_RESTORE_BY_RUNNER).toBe(String(process.pid));
    expect(calls.at(-1)!.args).toEqual(['compose', 'start', 'api', 'worker', 'web']);
    expect(paused).toEqual([true, false]);
  });

  it('always starts services after a failed restore and reports the restore error', async () => {
    const { deps, calls, paused } = setup((args) => args[1] === 'restore');
    await expect(restore(good, deps)).rejects.toThrow('docker exited 3');
    expect(calls.at(-1)!.args).toEqual(['compose', 'start', 'api', 'worker', 'web']);
    expect(paused).toEqual([true, false]);
  });
});

describe('runner backup', () => {
  it('returns the file name the script reports', () => {
    const { deps } = setup(undefined, {
      spawn: () => ({
        status: 0,
        stdout: `Database backup: /x/backups/${good}. Worktrees and runner journal remain.\n`,
        stderr: '',
      }),
    });
    expect(backup(deps)).toBe(good);
  });

  it('lists only backup files', async () => {
    expect((await listBackups(root)).map((x) => x.file)).toEqual([good]);
    expect(await listBackups(path.join(root, 'missing'))).toEqual([]);
  });

  it('records failures without an invalid file name', async () => {
    const save = vi.fn(async () => {});
    await expect(
      recordMaintenance('restore', '../x', () => Promise.reject(new Error('bad')), save),
    ).rejects.toThrow('bad');
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'restore', ok: false, error: 'bad' }),
    );
    expect(save.mock.calls[0]).not.toHaveProperty('0.file');
  });
});
