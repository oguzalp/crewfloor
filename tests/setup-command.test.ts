import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runSetupCommand } from '../apps/runner/src/setup-command';

// #28: the project's setup command runs in the worktree before the agent starts.
describe.skipIf(process.platform === 'win32')('runSetupCommand', () => {
  it('runs in the worktree and returns the output tail', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-setup-'));
    const out = await runSetupCommand('echo built > marker && echo done', dir);
    expect(out).toBe('done');
    expect((await fs.readFile(path.join(dir, 'marker'), 'utf8')).trim()).toBe('built');
    await fs.rm(dir, { recursive: true, force: true });
  });
  it('fails with the exit code and output, never with Crewfloor secrets in the env', async () => {
    process.env.RUNNER_TOKEN = 'secret-runner-token';
    await expect(
      runSetupCommand('echo "token=${RUNNER_TOKEN:-none}"; exit 3', os.tmpdir()),
    ).rejects.toThrow(/exited with code 3:\ntoken=none/);
    delete process.env.RUNNER_TOKEN;
  });
  it('stops on cancel and on timeout', async () => {
    const controller = new AbortController();
    const run = runSetupCommand('sleep 30', os.tmpdir(), controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(run).rejects.toThrow('Setup command cancelled');
    await expect(runSetupCommand('sleep 30', os.tmpdir(), undefined, 100)).rejects.toThrow(
      /timed out/,
    );
  });
});
