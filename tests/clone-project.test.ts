import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  cloneFolder,
  cloneProjectSchema,
  connectionRepo,
  defaultClonePath,
  parseCloneUrl,
  projectCloneCommandSchema,
  type ProjectCloneCommand,
} from '../packages/shared/src';
import { cloneProject } from '../apps/runner/src/clone-project';
import { explainGitError, gitAccess } from '../apps/runner/src/git-remote';

const exec = promisify(execFile);

describe('repository address (#7)', () => {
  it('takes https and ssh addresses and names the repository', () => {
    const ok = (text: string, url: string, repo: string) =>
      expect(parseCloneUrl(text)).toEqual({ url, repo });
    ok('https://github.com/acme/App.git', 'https://github.com/acme/App.git', 'App');
    ok(' https://gitlab.acme.io:8443/a/b/c/ ', 'https://gitlab.acme.io:8443/a/b/c', 'c');
    ok('https://oguz@bitbucket.org/acme/app.git', 'https://bitbucket.org/acme/app.git', 'app');
    ok('git@github.com:acme/app.git', 'git@github.com:acme/app.git', 'app');
    ok('ssh://git@git.acme.io:2222/a/app.git', 'ssh://git@git.acme.io:2222/a/app.git', 'app');
  });

  it('refuses other transports, local paths, options and secrets', () => {
    for (const text of [
      '',
      'http://github.com/acme/app',
      'git://github.com/acme/app',
      'file:///etc',
      '/srv/app',
      '../app',
      'C:\\app',
      'ext::sh -c id',
      'ext::sh',
      'git@host::ext',
      '--upload-pack=touch /tmp/x',
      '-oProxyCommand=id@host:x',
      'git@-oProxyCommand=id:x',
      'git@host:-x',
      'ssh://-oProxyCommand=id/x',
      'ssh://git@-host/x',
      'https://github.com',
      'https://github.com/acme/app?ref=main',
      'https://github.com/acme/app\nhttps://evil.test/x',
    ])
      expect(typeof parseCloneUrl(text), text).toBe('string');
    for (const text of ['https://me:tok@github.com/a/b', 'ssh://git:tok@github.com/a/b'])
      expect(parseCloneUrl(text)).toContain('password or token');
  });

  it('checks the address again in the runner command, and the branch', () => {
    const command = { projectId: randomUUID(), branch: null, path: '/srv/x', connection: null };
    const parse = (extra: object) =>
      projectCloneCommandSchema.safeParse({ ...command, url: 'https://a.io/b/c', ...extra });
    expect(parse({}).data?.url).toBe('https://a.io/b/c');
    expect(parse({ url: 'file:///etc' }).success).toBe(false);
    for (const branch of ['--upload-pack=x', 'a b', 'a..b', ''])
      expect(parse({ branch }).success, branch).toBe(false);
    expect(parse({ branch: 'release/1.2' }).success).toBe(true);
    expect(cloneProjectSchema.safeParse({ url: 'https://a.io/b/c', token: 'x' }).success).toBe(
      false,
    );
  });

  it('puts the clone in a folder named after the repository', () => {
    expect(defaultClonePath(['/srv/work/'], 'My.App')).toBe('/srv/work/My.App');
    expect(defaultClonePath(undefined, 'x')).toBeNull();
    expect(cloneFolder('..')).toBe('project');
    expect(cloneFolder('.github')).toBe('github');
  });

  it('matches a connection only to its own server', () => {
    const github = { kind: 'github_token', baseUrl: null };
    const gitlab = { kind: 'gitlab_token', baseUrl: 'https://git.acme.io' };
    expect(connectionRepo(github, 'git@github.com:Acme/App.git')?.path).toBe('acme/app');
    expect(connectionRepo(github, 'https://github.com.evil.test/a/b')).toBeNull();
    expect(connectionRepo(github, 'https://gitlab.com/a/b')).toBeNull();
    expect(connectionRepo(gitlab, 'ssh://git@git.acme.io:22/a/b/c')?.path).toBe('a/b/c');
    expect(connectionRepo(gitlab, 'https://gitlab.com/a/b')).toBeNull();
    expect(connectionRepo({ kind: 'linear_key' }, 'https://github.com/a/b')).toBeNull();
  });
});

describe('clone on the runner (#7)', () => {
  let temp: string;
  let root: string;
  let origin: string;
  const git = (...args: string[]) => exec('git', args);
  beforeAll(async () => {
    temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-clone-')));
    origin = path.join(temp, 'origin.git');
    const work = path.join(temp, 'work');
    await git('init', '-q', '-b', 'main', work);
    const commit = (text: string) =>
      git(
        ...['-C', work, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid'],
        ...['commit', '-q', '--allow-empty', '-m', text],
      );
    await fs.writeFile(path.join(work, 'a.txt'), 'main');
    await git('-C', work, 'add', '.');
    await commit('one');
    await git('-C', work, 'switch', '-q', '-c', 'next');
    await commit('two');
    await git('-C', work, 'switch', '-q', 'main');
    await git('clone', '-q', '--bare', work, origin);
  });
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(temp, 'projects-'));
  });
  afterAll(() => fs.rm(temp, { recursive: true, force: true }));

  const command = (extra: Partial<ProjectCloneCommand> = {}): ProjectCloneCommand => ({
    projectId: randomUUID(),
    url: origin,
    branch: null,
    path: path.join(root, 'app'),
    connection: null,
    ...extra,
  });
  // A local repository stands in for the server; the product allows https and ssh only.
  const run = (p: ProjectCloneCommand, options = {}) =>
    cloneProject(p, { roots: [root], protocols: 'file', ...options });

  it('clones into place, joins a running clone and accepts a repeated command', async () => {
    const p = command();
    await fs.mkdir(path.join(root, `.crewfloor-clone-${p.projectId}-old`));
    await Promise.all([run(p), run(p)]);
    await run(p);
    expect(await fs.readFile(path.join(p.path, 'a.txt'), 'utf8')).toBe('main');
    expect(await fs.readdir(root)).toEqual(['app']);
    const { stdout } = await git('-C', p.path, 'remote', 'get-url', 'origin');
    expect(stdout.trim()).toBe(origin);
  });

  it('checks out the chosen branch, and does not take a clone of another one', async () => {
    const p = command({ branch: 'next' });
    await run(p);
    const { stdout } = await git('-C', p.path, 'branch', '--show-current');
    expect(stdout.trim()).toBe('next');
    await expect(run({ ...p, branch: 'main' })).rejects.toThrow('already exists');
  });

  it('never writes to a folder that exists, and stays inside the roots', async () => {
    const p = command();
    await fs.mkdir(p.path);
    await expect(run(p)).rejects.toThrow('already exists');
    expect(await fs.readdir(p.path)).toEqual([]);
    await expect(run(command({ path: path.join(temp, 'outside') }))).rejects.toThrow(
      'outside PROJECT_ROOTS',
    );
  });

  it('leaves nothing behind when it fails, and works on the next try', async () => {
    const p = command({ branch: 'missing' });
    await expect(run(p)).rejects.toThrow('no branch or tag missing');
    await expect(run(command({ url: path.join(temp, 'nowhere.git') }))).rejects.toThrow(
      'was not found',
    );
    expect(await fs.readdir(root)).toEqual([]);
    await run({ ...p, branch: null });
    expect(await fs.readdir(root)).toEqual(['app']);
  });

  it('refuses transports other than https and ssh by itself', async () => {
    const mark = path.join(temp, 'ran');
    await expect(
      cloneProject(command({ url: `ext::touch ${mark}` }), { roots: [root] }),
    ).rejects.toThrow('not allowed');
    await expect(cloneProject(command(), { roots: [root] })).rejects.toThrow('not allowed');
    await expect(fs.access(mark)).rejects.toThrow();
  });

  it('stops a clone that hangs', async () => {
    const started = Date.now();
    await expect(
      run(command({ url: 'ext::sleep 30' }), { protocols: 'ext', timeoutMs: 300 }),
    ).rejects.toThrow('timed out');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(await fs.readdir(root)).toEqual([]);
  });
});

describe('sign-in for a clone (#7)', () => {
  const connection = {
    name: 'Work',
    kind: 'github_token',
    credentialRef: 'CLONE_TEST_TOKEN',
    baseUrl: null,
  };
  const fill = async (env: Record<string, string>, host: string) => {
    const child = execFile('git', ['credential', 'fill'], {
      env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
    });
    let out = '';
    child.stdout!.on('data', (x) => (out += x));
    child.stdin!.end(`protocol=https\nhost=${host}\n\n`);
    await new Promise((resolve) => child.on('close', resolve));
    return out;
  };
  beforeAll(() => vi.stubEnv('CLONE_TEST_TOKEN', 'pat-sentinel'));
  afterAll(() => vi.unstubAllEnvs());

  it('hands the token to its own server only, through a file that is removed', async () => {
    const access = await gitAccess(connection, 'git@github.com:acme/app.git');
    expect(JSON.stringify(access.env)).not.toContain('pat-sentinel');
    expect(await fill(access.env, 'github.com')).toContain('password=pat-sentinel');
    expect(await fill(access.env, 'evil.test')).not.toContain('pat-sentinel');
    await access.close();
    expect(await fill(access.env, 'github.com')).not.toContain('pat-sentinel');
    await expect(gitAccess(connection, 'https://gitlab.com/a/b')).rejects.toThrow(
      'not for the server',
    );
  });

  it('says what failed in plain words', () => {
    const noLogin =
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
    expect(explainGitError(noLogin)).toContain('gh auth login');
    expect(explainGitError(noLogin, 'Work')).toContain('connection "Work"');
    expect(
      explainGitError('Host key verification failed.\nfatal: Could not read from remote'),
    ).toContain('does not know this SSH server');
    expect(explainGitError('fatal: Could not resolve host: x.test')).toContain('could not reach');
    expect(explainGitError('a\nb\nc\nfatal: token=abc123')).toBe('b\nc\nfatal: token=[REDACTED]');
    expect(explainGitError('fatal: bad reply from https://me:pw@a.test/x')).toBe(
      'fatal: bad reply from https://a.test/x',
    );
  });
});
