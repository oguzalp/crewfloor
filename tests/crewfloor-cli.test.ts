import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { imagesReady, removeImages } from '../scripts/cli/images.mjs';
import {
  installed,
  keepData,
  keptDir,
  removeLauncher,
  requireInstalled,
  returnData,
  writeLauncher,
  writeMarker,
} from '../scripts/cli/install.mjs';
import { refuseActiveRuns, setupUrl } from '../scripts/cli/service.mjs';
import { foreignProject, preflight } from '../scripts/cli/system.mjs';
import { compareVersions, newestTag, releaseTag } from '../scripts/cli/versions.mjs';
import { commandsInFlight, runnerPid } from '../scripts/runner-state.mjs';

const repo = path.resolve(import.meta.dirname, '..');
let home: string;
let root: string;
const write = async (file: string, text: string) => {
  const full = path.join(root, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, text);
};
const readKept = (name: string) => fs.readFile(path.join(keptDir(root), name), 'utf8');
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-cli-'));
  root = path.join(home, 'app');
  await fs.mkdir(root);
});
afterEach(() => fs.rm(home, { recursive: true, force: true }));

describe('release versions', () => {
  it('picks the newest release by number and ignores pre-releases', () => {
    const tags = ['v1.9.0', 'v1.10.0', 'v1.11.0-beta.1', 'v1.2.0', 'nightly'];
    expect(newestTag(tags.map((t) => `abc\trefs/tags/${t}`).join('\n'))).toBe('v1.10.0');
    expect(newestTag('')).toBeNull();
  });
  it('compares and normalizes versions', () => {
    expect(releaseTag('1.2.0')).toBe('v1.2.0');
    expect(releaseTag('v1.2.0')).toBe('v1.2.0');
    expect(() => releaseTag('main')).toThrow('not a release version');
    expect(() => releaseTag('--upload-pack=x')).toThrow('not a release version');
    expect(compareVersions('v1.10.0', 'v1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0);
  });
});

describe('preflight', () => {
  const docker =
    (answers: Record<string, string | null>) =>
    (_bin: string, args: string[]): string | null =>
      answers[args.slice(0, 2).join(' ')] ?? (args.join(' ') in answers ? null : 'ok');
  const project = (dir: string, Status = 'running(4)') =>
    JSON.stringify([{ Name: 'crewfloor', Status, ConfigFiles: `${dir}/compose.yaml` }]);

  it('names what is missing', async () => {
    const check = (answers: Record<string, null>) => preflight(root, { read: docker(answers) });
    await expect(check({ '--version': null })).rejects.toThrow('Docker is not installed');
    await expect(check({ 'compose version': null })).rejects.toThrow('Docker Compose is missing');
    await expect(check({ info: null })).rejects.toThrow('Docker is not running');
  });
  it('refuses beside another checkout and names its folder', async () => {
    const read = docker({ 'compose ls': project('/other/crewfloor') });
    await expect(preflight(root, { read })).rejects.toThrow('from /other/crewfloor');
    expect(foreignProject(JSON.parse(project(root)), root)).toBeNull();
  });
  it('names a busy port, unless this install holds it', async () => {
    const busy = async (port: number) => port === 4310;
    const stopped = docker({ 'compose ls': project(root, 'exited(4)') });
    await expect(preflight(root, { ports: true, read: stopped, busy })).rejects.toThrow(
      'Port 4310 is in use',
    );
    await expect(preflight(root, { read: stopped, busy })).resolves.toBeUndefined();
    const running = docker({ 'compose ls': project(root) });
    await expect(preflight(root, { ports: true, read: running, busy })).resolves.toBeUndefined();
  });
});

describe('host runner state', () => {
  const pidFile = '.local/runner/runner.pid';
  const alive = () => true;
  it('accepts a live runner and drops a pid that now belongs to another program', async () => {
    await write(pidFile, '4242');
    const runner = { kill: alive, describe: () => 'node --import tsx apps/runner/src/index.ts' };
    expect(await runnerPid(root, runner)).toBe(4242);
    expect(await runnerPid(root, { kill: alive, describe: () => null })).toBe(4242);
    expect(await runnerPid(root, { kill: alive, describe: () => '/usr/bin/safari' })).toBeNull();
    await expect(fs.stat(path.join(root, pidFile))).rejects.toThrow('ENOENT');
    expect(await runnerPid(root)).toBeNull();
  });
  it('counts unfinished commands and ignores broken records', async () => {
    await write('.local/runner/journal/a.json', '{"state":"started"}');
    await write('.local/runner/journal/b.json', '{"state":"done"}');
    await write('.local/runner/journal/c.json', '{');
    expect(await commandsInFlight(root)).toBe(1);
    // No live runner: nothing would be interrupted.
    await expect(refuseActiveRuns(root, { command: 'stop' })).resolves.toBeUndefined();
  });
});

describe('install data', () => {
  it('keeps settings and backups on uninstall and returns them on reinstall', async () => {
    await write('.env', 'APP_TOKEN=first');
    await write('backups/a.sql', 'dump');
    await keepData(root);
    expect(await fs.readdir(root)).toEqual([]);
    await returnData(root);
    expect(await fs.readFile(path.join(root, '.env'), 'utf8')).toBe('APP_TOKEN=first');
    expect(await fs.readFile(path.join(root, 'backups/a.sql'), 'utf8')).toBe('dump');
    await expect(fs.stat(keptDir(root))).rejects.toThrow('ENOENT');
  });
  it('never replaces a file: current settings win and older copies stay aside', async () => {
    await write('.env', 'old');
    await keepData(root);
    await write('.env', 'current');
    await returnData(root);
    expect(await fs.readFile(path.join(root, '.env'), 'utf8')).toBe('current');
    await keepData(root);
    expect(await readKept('.env')).toBe('current');
    const aside = (await fs.readdir(keptDir(root))).find((n) => n.startsWith('.env.old-'));
    expect(await readKept(aside!)).toBe('old');
  });
  it('tells an installed copy from a clone', async () => {
    await expect(requireInstalled(root)).rejects.toThrow('is a clone');
    await writeMarker(root, { version: 'v1.2.0' });
    expect(await requireInstalled(root)).toEqual({ version: 'v1.2.0' });
  });
});

describe('ready-made images', () => {
  const setup = (pullFails = false) => {
    const calls: string[] = [];
    const have = new Set<string>();
    return {
      calls,
      have,
      log: () => {},
      ask: (_: string, args: string[]) => (args[0] === 'rmi' || have.has(args[2]) ? 'ok' : null),
      pull: (_: string, args: string[]) => {
        calls.push(args.join(' '));
        if (pullFails && args[2].includes('-web')) throw new Error('denied');
        if (args[0] === 'tag') have.add(args[2]);
      },
    };
  };
  it('pulls a release once and again after an update', async () => {
    await writeMarker(root, { version: 'v1.2.0', images: null });
    const docker = setup();
    expect(await imagesReady(root, docker)).toBe(true);
    expect(docker.calls).toContain('pull --quiet ghcr.io/oguzalp/crewfloor-api:1.2.0');
    expect(docker.calls).toHaveLength(6);
    expect(await imagesReady(root, docker)).toBe(true);
    expect(docker.calls).toHaveLength(6);
    await writeMarker(root, { version: 'v1.3.0', images: 'v1.2.0' });
    expect(await imagesReady(root, docker)).toBe(true);
    expect(docker.calls).toHaveLength(12);
    docker.have.clear(); // Removed by hand, for example with `docker image prune -a`.
    expect(await imagesReady(root, docker)).toBe(true);
    expect(docker.calls).toHaveLength(18);
  });
  it('builds instead when one image cannot be pulled, without mixing releases', async () => {
    await writeMarker(root, { version: 'v1.3.0', images: 'v1.2.0' });
    const docker = setup(true);
    expect(await imagesReady(root, docker)).toBe(false);
    expect(docker.calls.some((c) => c.startsWith('tag'))).toBe(false);
    expect((await installed(root)).images).toBeNull();
  });
  it('removes only its own image names on uninstall', () => {
    const calls: string[] = [];
    removeImages((_: string, args: string[]) => {
      calls.push(args.join(' '));
      return null; // Already gone, or still used by another container: not a reason to stop.
    });
    expect(calls).toEqual(['api', 'worker', 'web'].map((n) => `rmi crewfloor-${n}:latest`));
  });
  it('always builds in a clone', async () => {
    const docker = setup();
    expect(await imagesReady(root, docker)).toBe(false);
    expect(docker.calls).toEqual([]);
  });
});

describe('launcher', () => {
  it('runs the command with a quoted path, and falls back when its Node is gone', async () => {
    const odd = path.join(home, "it's here");
    await fs.mkdir(path.join(odd, 'scripts'), { recursive: true });
    await fs.writeFile(path.join(odd, 'scripts/crewfloor.mjs'), 'console.log(process.argv[2])');
    const bin = path.join(home, 'bin');
    for (const node of [process.execPath, '/gone/node']) {
      const file = await writeLauncher(odd, bin, node);
      const PATH = `${path.dirname(process.execPath)}:${process.env.PATH}`;
      const r = spawnSync(file, ['a b'], { encoding: 'utf8', env: { ...process.env, PATH } });
      expect(r.stdout).toBe('a b\n');
    }
    await removeLauncher(path.join(bin, 'crewfloor'));
    expect(await fs.readdir(bin)).toEqual([]);
  });
  it("leaves someone else's command alone", async () => {
    const file = path.join(home, 'crewfloor');
    await fs.writeFile(file, 'mine');
    await expect(writeLauncher(root, home)).rejects.toThrow("not Crewfloor's");
    await removeLauncher(file);
    expect(await fs.readFile(file, 'utf8')).toBe('mine');
  });
});

describe('command line', () => {
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [path.join(repo, 'scripts/crewfloor.mjs'), ...args], {
      encoding: 'utf8',
    });
  it('shows help and refuses what it does not know, without a stack trace', () => {
    expect(cli().stdout).toContain('Usage: crewfloor <command>');
    expect(cli('update', '--help').stdout).toContain('Usage: crewfloor <command>');
    for (const args of [
      ['nope'],
      ['toString'],
      ['stop', '--fore'],
      ['start', 'x'],
      ['logs', 'y'],
    ]) {
      const r = cli(...args);
      expect(r.status).toBe(1);
      expect(r.stderr).not.toContain('    at ');
    }
  });
  it('asks for the account name before it resets a password', () => {
    expect(cli('reset-password').stderr).toContain('Name the account');
  });
  it('never updates or uninstalls a clone', () => {
    expect(cli('update').stderr).toContain('is a clone');
    expect(cli('uninstall', '--yes').stderr).toContain('is a clone');
  });
  it('keeps the setup token out of what the browser sends', () => {
    const url = new URL(setupUrl('a+b/c'));
    expect(url.pathname + url.search).toBe('/');
    expect(new URLSearchParams(url.hash.slice(1)).get('setup')).toBe('a+b/c');
  });
  it('uses only Node modules, because it runs before any package is installed', async () => {
    const files = ['crewfloor.mjs', 'runner-state.mjs'];
    for (const f of await fs.readdir(path.join(repo, 'scripts/cli'))) files.push(`cli/${f}`);
    for (const f of files) {
      const text = await fs.readFile(path.join(repo, 'scripts', f), 'utf8');
      for (const [, from] of text.matchAll(/from '([^']+)'/g)) expect(from).toMatch(/^(node:|\.)/);
    }
  });
});

describe('install.sh', () => {
  const sh = (...args: string[]) =>
    spawnSync('bash', [path.join(repo, 'scripts/install.sh'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, CREWFLOOR_HOME: path.join(home, 'none') },
    });
  it('refuses bad options before it touches anything', async () => {
    expect(sh('--foo').stderr).toContain('unknown option --foo');
    expect(sh('--version').stderr).toContain('--version needs a number');
    expect(sh('--version', 'v1.2.0-beta.1').stderr).toContain('is not a release version');
    await expect(fs.stat(path.join(home, 'none'))).rejects.toThrow('ENOENT');
  });
  it('is plain ASCII, or the Bash of macOS stops at "$VERSION…"', async () => {
    const text = await fs.readFile(path.join(repo, 'scripts/install.sh'), 'utf8');
    expect(text.match(/[^\t\n\x20-\x7e]+/g)).toBeNull();
  });
  it('runs nothing when the download stops halfway', async () => {
    const text = await fs.readFile(path.join(repo, 'scripts/install.sh'), 'utf8');
    expect(text.trimEnd().split('\n').at(-1)).toBe('main "$@"');
    const half = text.slice(0, text.lastIndexOf('main "$@"'));
    const r = spawnSync('bash', ['-s', '--', '--foo'], { encoding: 'utf8', input: half });
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).toBe('');
  });
});
