import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentProgram, ensureAgentProgram } from '../apps/runner/src/agent-program';
import { INSTALL_PROMPT, withInstallPrompt } from '../apps/runner/src/install-prompt';
import { runnerConfig } from '../apps/runner/src/config';

const original = { ...runnerConfig, PATH: process.env.PATH };
let dir = '';
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-agent-program-'));
  process.env.PATH = dir;
  Object.assign(runnerConfig, { opencode: 'opencode', codex: 'codex' });
});
afterEach(async () => {
  process.env.PATH = original.PATH;
  Object.assign(runnerConfig, { opencode: original.opencode, codex: original.codex });
  await fs.rm(dir, { recursive: true, force: true });
});
const connection = (kind: string) => ({ kind, name: 'c' }) as never;
const asks = (yes = true) => ({
  approve: vi.fn(async (_question: string) => yes),
  note: vi.fn(async () => {}),
  install: vi.fn(async () => {}),
});

describe('the install instruction', () => {
  const run = {
    provider: 'claude',
    path: '/p',
    platformToken: 't',
    instructions: 'Be brief.',
  } as const;
  it('follows the instructions of a run that has the tool, and only there', () => {
    expect(withInstallPrompt(run)).toBe(`Be brief.\n\n${INSTALL_PROMPT}`);
    expect(withInstallPrompt({ ...run, instructions: undefined })).toBe(INSTALL_PROMPT);
    expect(withInstallPrompt({ ...run, platformToken: undefined })).toBe('Be brief.');
    expect(withInstallPrompt({ ...run, provider: 'openrouter' })).toBe('Be brief.');
  });
});

describe('the program an agent runs on', () => {
  it('is installed after a yes when the machine lacks it', async () => {
    const a = asks();
    expect(await ensureAgentProgram({ provider: 'acp' }, a)).toBe(true);
    expect(a.approve.mock.calls[0][0]).toMatch(/^Install opencode .*@opencode\/cli/);
    expect(a.install).toHaveBeenCalledWith(
      { program: 'opencode', tool: 'opencode', version: '2', npm: '@opencode/cli' },
      runnerConfig.tools,
    );
  });
  it('stops the run after a no or a failed installation', async () => {
    const no = asks(false);
    await expect(ensureAgentProgram({ provider: 'acp' }, no)).rejects.toThrow(/was not allowed/);
    expect(no.install).not.toHaveBeenCalled();
    const broken = { ...asks(), install: vi.fn(async () => Promise.reject(new Error('offline'))) };
    await expect(ensureAgentProgram({ provider: 'acp' }, broken)).rejects.toThrow(/offline/);
  });
  it('asks nothing when it is there, or set to a path', async () => {
    const a = asks();
    runnerConfig.opencode = '/opt/opencode';
    expect(await ensureAgentProgram({ provider: 'acp' }, a)).toBe(false);
    runnerConfig.opencode = 'opencode';
    await fs.writeFile(path.join(dir, 'opencode'), '', { mode: 0o755 });
    expect(await ensureAgentProgram({ provider: 'acp' }, a)).toBe(false);
    expect(a.approve).not.toHaveBeenCalled();
  });
  it('is offered only when it works without a sign-in on the machine', () => {
    const codex = (kind?: string) =>
      agentProgram({ provider: 'codex', ...(kind ? { connection: connection(kind) } : {}) });
    expect(codex('openai_key')).toMatchObject({ npm: '@openai/codex' });
    expect(codex('codex_local_login')).toBe(null);
    expect(codex()).toBe(null);
    expect(agentProgram({ provider: 'claude' })).toBe(null);
  });
});
