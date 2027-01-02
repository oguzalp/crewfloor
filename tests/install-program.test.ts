import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runnerConfig } from '../apps/runner/src/config';
import {
  binFolder,
  installPlan,
  installProgram,
  installQuestion,
  missingProgram,
  onPath,
} from '../apps/runner/src/install-program';
import { setUpProject, setupPending } from '../apps/runner/src/project-setup';

let dir = '';
const original = { ...runnerConfig, PATH: process.env.PATH };
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-install-'));
  runnerConfig.state = path.join(dir, 'state');
  runnerConfig.tools = path.join(dir, 'to ols');
  process.env.PATH = `${original.PATH}:${binFolder(runnerConfig.tools)}`;
});
afterEach(async () => {
  Object.assign(runnerConfig, { state: original.state, tools: original.tools });
  process.env.PATH = original.PATH;
  await fs.rm(dir, { recursive: true, force: true });
});
const script = async (file: string, body: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
};

describe.skipIf(process.platform === 'win32')('a missing program', () => {
  it('is found in what the shell, env and make print', async () => {
    const missing = (text: string) => missingProgram(text);
    expect(await missing('exited with code 127:\n/bin/sh: 1: nope-a: not found')).toBe('nope-a');
    expect(await missing('/bin/sh: line 1: nope-b: command not found')).toBe('nope-b');
    expect(await missing("env: 'nope-c': No such file or directory")).toBe('nope-c');
    expect(await missing('make: nope-d: No such file or directory')).toBe('nope-d');
    expect(await missing('sh: 1: sh: not found')).toBe(null);
    expect(await missing('error: page not found')).toBe(null);
    expect(await missing('tests failed')).toBe(null);
  });

  it('gets the version the project asks for, and only a plain one', async () => {
    const write = (name: string, text: string) => fs.writeFile(path.join(dir, name), text);
    await write('package.json', '{ "packageManager": "pnpm@11.10.0+sha512.abc" }');
    await write('.tool-versions', 'java temurin-21\nmaven $(id)\n');
    await write('.nvmrc', 'v22.12.0\n');
    expect(await installPlan('pnpm', dir)).toMatchObject({ npm: 'pnpm', version: '11.10.0' });
    expect(await installPlan('javac', dir)).toEqual({
      program: 'javac',
      tool: 'java',
      version: 'temurin-21',
    });
    expect(await installPlan('mvn', dir)).toMatchObject({ tool: 'maven', version: 'latest' });
    expect(await installPlan('npx', dir)).toMatchObject({ tool: 'node', version: '22.12.0' });
    await write('package.json', '{ "packageManager": "yarn@4.5.0" }');
    expect(await installPlan('yarn', dir)).toMatchObject({ npm: '@yarnpkg/cli-dist' });
    expect(await installPlan('docker', dir)).toBe(null);
    expect(await installPlan('--prefix', dir)).toBe(null);
  });

  it('is named on the card with its source and folder', async () => {
    const plan = (await installPlan('mvn', dir))!;
    expect(installQuestion(plan, '/tools')).toMatch(/Install mvn.*newest.*maven.*mise.*\/tools/);
  });

  it('is installed from npm, without the secrets of Crewfloor', async () => {
    const fake = path.join(dir, 'fake');
    await script(
      path.join(fake, 'npm'),
      `mkdir -p "$4/bin"; echo "$5 \${CREWFLOOR_RUN_TOKEN:-none}" > "$4/args"
printf '#!/bin/sh\\necho "hi $1"\\n' > "$4/bin/nope-pnpm"; chmod +x "$4/bin/nope-pnpm"`,
    );
    const plan = { program: 'nope-pnpm', tool: 'pnpm', version: '1.2.3', npm: 'pnpm' };
    await installProgram(plan, runnerConfig.tools, {
      PATH: `${fake}:${original.PATH}`,
      CREWFLOOR_RUN_TOKEN: 'secret',
    });
    const args = await fs.readFile(path.join(runnerConfig.tools, 'npm', 'args'), 'utf8');
    expect(args.trim()).toBe('pnpm@1.2.3 none');
    expect(await onPath('nope-pnpm')).toBe(true);
    expect(execFileSync('nope-pnpm', ['a b']).toString().trim()).toBe('hi a b');
  });

  it('is installed through mise, and a failure says why', async () => {
    const fake = path.join(dir, 'fake');
    const tool = path.join(dir, 'java', 'bin');
    await script(path.join(tool, 'nope-java'), 'echo java');
    const mise = (body: string) =>
      script(
        path.join(fake, 'npm'),
        `mkdir -p "$4/bin"; cat > "$4/bin/mise" <<'X'\n#!/bin/sh\n${body}\nX\nchmod +x "$4/bin/mise"`,
      );
    const env = { PATH: `${fake}:${original.PATH}` };
    const plan = { program: 'nope-java', tool: 'java', version: '21' };
    await mise(`[ "$1" = bin-paths ] && echo ${tool}; [ "$2" = java@21 ]`);
    await installProgram(plan, runnerConfig.tools, env);
    expect(execFileSync('nope-java').toString().trim()).toBe('java');
    await expect(
      installProgram({ ...plan, program: 'nope-other' }, runnerConfig.tools, env),
    ).rejects.toThrow('no program named nope-other');
    await mise('echo "tool not found in registry" >&2; exit 1');
    await expect(installProgram(plan, runnerConfig.tools, env)).rejects.toThrow(
      /mise install failed:\ntool not found/,
    );
  });
});

describe.skipIf(process.platform === 'win32')('the setup command with a missing program', () => {
  const setup = (over: Partial<Parameters<typeof setUpProject>[0]> = {}) => ({
    command: 'nope-tool > made && echo ready',
    cwd: dir,
    signal: new AbortController().signal,
    approve: vi.fn(async () => true),
    note: vi.fn(async () => {}),
    install: vi.fn(async (_plan: unknown, tools: string) =>
      script(path.join(binFolder(tools), 'nope-tool'), 'echo made'),
    ),
    ...over,
  });

  it('asks, installs and runs again in the same run', async () => {
    const s = setup();
    expect(await setUpProject(s)).toBe('ready');
    expect(s.approve).toHaveBeenCalledTimes(1);
    expect(s.install).toHaveBeenCalledTimes(1);
    expect(await setupPending(dir)).toBe(false);
  });

  it('stays unfinished after a no, so Try again runs it again', async () => {
    const no = setup({ approve: vi.fn(async () => false) });
    await expect(setUpProject(no)).rejects.toThrow(/Installing nope-tool was not allowed/);
    expect(no.install).not.toHaveBeenCalled();
    expect(await setupPending(dir)).toBe(true);
    expect(await setUpProject(setup())).toBe('ready');
    expect(await setupPending(dir)).toBe(false);
  });

  it('does not ask twice for a program that stays missing, nor for another failure', async () => {
    const useless = setup({ install: vi.fn(async () => {}) });
    await expect(setUpProject(useless)).rejects.toThrow(/nope-tool/);
    expect(useless.approve).toHaveBeenCalledTimes(1);
    const broken = setup({ command: 'echo bad lockfile; exit 1' });
    await expect(setUpProject(broken)).rejects.toThrow(/bad lockfile/);
    expect(broken.approve).not.toHaveBeenCalled();
    expect(await setupPending(dir)).toBe(true);
  });

  it('says why an installation failed', async () => {
    const offline = setup({
      install: vi.fn(async () => {
        throw new Error('no network');
      }),
    });
    await expect(setUpProject(offline)).rejects.toThrow(/could not be installed: no network/);
  });
});
