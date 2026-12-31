import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { extensionManifestSchema } from '../packages/shared/src';
import { bundleFiles, bundleVersion, runnerBundle } from '../apps/api/src/runner-bundle';
import { mintSetupCode } from '../apps/api/src/runner-setup';
import { hostTools, toolReport } from '../apps/runner/src/host-tools';
import { updateDue } from '../apps/runner/src/self-update';
import { installCommand, reachable, setupStage } from '../apps/web/components/settings/runners';

const repo = path.resolve(import.meta.dirname, '..');
const script = path.join(repo, 'apps/runner/install.sh');
const text = fs.readFileSync(script, 'utf8');

describe('setup code (#269)', () => {
  it('is easy to read and different every time', () => {
    const codes = Array.from({ length: 50 }, mintSetupCode);
    for (const code of codes)
      expect(code).toMatch(/^([A-HJKMNP-TV-Z2-9]{4}-){2}[A-HJKMNP-TV-Z2-9]{4}$/);
    expect(new Set(codes).size).toBe(50);
  });
});

describe('runner bundle (#269)', () => {
  it('has what a runner needs and never a dotfile or an installed package', async () => {
    const files = await bundleFiles();
    for (const needed of [
      'pnpm-lock.yaml',
      'apps/runner/src/index.ts',
      'packages/shared/package.json',
    ])
      expect(files).toContain(needed);
    expect(files.filter((f) => /(^|\/)(\.|node_modules)/.test(f))).toEqual([]);
    expect(files.filter((f) => /^(apps\/(api|web)|tests|docs)\//.test(f))).toEqual([]);
  });
  it('leaves out an .env and other private files that lie in its folders', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
    for (const name of ['apps/runner', 'packages/shared', 'extensions'])
      fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, 'apps/runner/.env'), 'RUNNER_TOKEN=x');
    fs.writeFileSync(path.join(dir, 'apps/runner/index.ts'), '');
    fs.symlinkSync('/etc/hosts', path.join(dir, 'extensions/link'));
    expect((await bundleFiles(dir)).filter((f) => f.includes('/'))).toEqual([
      'apps/runner/index.ts',
    ]);
    fs.rmSync(dir, { recursive: true });
  });
  it('has a version that changes with its content, not with a new checkout', async () => {
    const build = (content: string) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
      for (const name of ['apps/runner', 'packages/shared', 'extensions'])
        fs.mkdirSync(path.join(dir, name), { recursive: true });
      for (const name of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'])
        fs.writeFileSync(path.join(dir, name), '');
      fs.writeFileSync(path.join(dir, 'tsconfig.base.json'), '');
      fs.writeFileSync(path.join(dir, 'apps/runner/index.ts'), content);
      return dir;
    };
    const dirs = [build('a'), build('a'), build('b')];
    const [first, again, changed] = await Promise.all(dirs.map(bundleVersion));
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(again).toBe(first);
    expect(changed).not.toBe(first);
    for (const dir of dirs) fs.rmSync(dir, { recursive: true });
  });
  it('is a tar.gz that lists those files', async () => {
    const r = spawnSync('tar', ['-tf', '-'], { input: gunzipSync(await runnerBundle()) });
    expect(r.stdout.toString().trim().split('\n').sort()).toEqual((await bundleFiles()).sort());
  });
});

describe('install.sh of a runner (#269)', () => {
  const run = (...args: string[]) => spawnSync('bash', [script, ...args], { encoding: 'utf8' });
  it('is ASCII and valid', () => {
    expect(Buffer.byteLength(text)).toBe(text.length);
    expect(spawnSync('bash', ['-n', script]).status).toBe(0);
  });
  it('finds and downloads Node exactly as the installer of Crewfloor does', () => {
    const installer = fs.readFileSync(path.join(repo, 'scripts/install.sh'), 'utf8');
    const node = (t: string) =>
      t.slice(t.indexOf('node_ok() {'), t.indexOf('\n}\n', t.indexOf('download_node() {')));
    const version = (t: string) => /^NODE_VERSION=\S+/m.exec(t)![0];
    expect(node(text)).toBe(node(installer));
    expect(version(text)).toBe(version(installer));
  });
  it('hands every function it calls as the runner user to that user', () => {
    const names = /local names="([^"]+)"/.exec(text)![1].split(' ');
    const userPart = text.slice(text.indexOf('say() {'), text.indexOf('# Calls a function above'));
    const defined = [...userPart.matchAll(/^([a-z_]+)\(\) \{/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual(defined.sort());
  });
  it.each([
    [['--url', 'http://crewfloor.example.com', '--code', 'A'], 'https address'],
    [['--url', 'https://x.example.com/$(id)', '--code', 'A'], 'https address'],
    [['--url', 'https://x.example.com'], '--code is missing'],
    [['--url', 'https://x.example.com', '--code', 'a"b'], '--code is missing'],
    [['--url'], 'needs a value'],
    [['--what'], 'unknown option'],
  ])('refuses %j before it changes anything', (args, why) => {
    const r = run(...args);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(why);
  });
});

describe('update of a runner (#269)', () => {
  const minute = 60_000;
  const env = { CREWFLOOR_RUNNER_VERSION: 'a' };
  it('stops for another version only while it has nothing to do', () => {
    expect(updateDue('b', true, minute, env)).toBe(true);
    expect(updateDue('b', false, minute, env)).toBe(false);
    expect(updateDue('a', true, minute, env)).toBe(false);
  });
  it('leaves a runner alone that was not set up with the command, or an older control plane', () => {
    expect(updateDue('b', true, minute, {})).toBe(false);
    expect(updateDue(undefined, true, minute, env)).toBe(false);
    expect(updateDue(null, true, minute, env)).toBe(false);
  });
  it('tries again an hour after an update that failed', () => {
    const failed = { ...env, CREWFLOOR_UPDATE_FAILED: '1' };
    expect(updateDue('b', true, 59 * minute, failed)).toBe(false);
    expect(updateDue('b', true, 60 * minute, failed)).toBe(true);
  });
});

describe('tools of a runner (#269)', () => {
  const extension = {
    name: 'Example',
    tools: [{ command: 'example', name: 'Example CLI', install: 'npm install -g example' }],
  };
  it('lists what is ready, and how to add what is missing as the runner user', () => {
    const out = toolReport(hostTools([extension]), 'crewfloor', ([c]) => c === 'git');
    expect(out).toContain('ready    Git\n');
    expect(out).toContain('missing  Example CLI (for Example)');
    expect(out).toContain('sudo -iu crewfloor');
    expect(out).toContain('Example CLI: npm install -g example');
    expect(out).not.toContain('git-scm.com');
  });
  it('asks for nothing when all is there', () => {
    expect(toolReport(hostTools([]), '', () => true)).not.toContain('missing');
  });
  it('takes only plain program names from a manifest', () => {
    const manifest = { id: 'x', name: 'X', version: '1.0.0', apiVersion: 1 };
    expect(extensionManifestSchema.safeParse(manifest).success).toBe(true);
    const tools = [{ command: 'rm -rf', name: 'X', install: 'x' }];
    expect(extensionManifestSchema.safeParse({ ...manifest, tools }).success).toBe(false);
  });
});

describe('setup dialog (#269)', () => {
  it('makes the command for each system', () => {
    const origin = 'https://crewfloor.example.com';
    const start = `curl -fsSL ${origin}/api/v1/runner/install.sh | `;
    const end = `bash -s -- --url ${origin} --code AB`;
    expect(installCommand(origin, 'AB', 'linux')).toBe(`${start}sudo ${end}`);
    expect(installCommand(origin, 'AB', 'linux', true)).toBe(`${start}sudo ${end} --own-user`);
    expect(installCommand(origin, 'AB', 'mac', true)).toBe(start + end);
  });
  it('knows an address that other machines cannot reach', () => {
    expect(reachable('https://crewfloor.example.com')).toBe(true);
    for (const x of ['http://127.0.0.1:4311', 'https://localhost', 'http://crewfloor.example.com'])
      expect(reachable(x)).toBe(false);
  });
  it('counts as online only with a heartbeat after the code was used', () => {
    const runner = { setupPending: false, online: true, lastSeenAt: 'old' };
    const known = { used: false, listed: true, seenAtUse: undefined };
    expect(setupStage(undefined, known)).toBe('waiting');
    expect(setupStage({ ...runner, setupPending: true }, known)).toBe('waiting');
    expect(setupStage(runner, { ...known, listed: false })).toBe('waiting');
    expect(setupStage(runner, known)).toBe('expired');
    expect(setupStage(runner, { ...known, used: true })).toBe('installing');
    expect(setupStage(runner, { ...known, used: true, seenAtUse: 'old' })).toBe('installing');
    expect(
      setupStage({ ...runner, lastSeenAt: 'new' }, { ...known, used: true, seenAtUse: 'old' }),
    ).toBe('online');
    expect(setupStage(runner, { ...known, used: true, seenAtUse: null })).toBe('online');
  });
});
