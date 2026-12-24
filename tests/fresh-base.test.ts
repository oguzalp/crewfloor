import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runnerConfig } from '../apps/runner/src/config';
import { freshBase } from '../apps/runner/src/fresh-base';
import { prepareWorkspace } from '../apps/runner/src/workspace';

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (
    await exec('git', [
      ...['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid'],
      ...args,
    ])
  ).stdout.trim();

describe('fetch before each run (#7)', () => {
  const temps: string[] = [];
  const original = { ...runnerConfig };
  let project: string;
  let elsewhere: string;
  beforeEach(async () => {
    const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-fresh-')));
    temps.push(temp);
    runnerConfig.roots = [temp];
    runnerConfig.state = path.join(temp, 'state');
    runnerConfig.worktrees = path.join(temp, 'worktrees');
    const origin = path.join(temp, 'origin.git');
    elsewhere = path.join(temp, 'elsewhere');
    project = path.join(temp, 'project');
    await git(temp, 'init', '-q', '-b', 'main', elsewhere);
    await git(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'one');
    await git(temp, 'clone', '-q', '--bare', elsewhere, origin);
    await git(elsewhere, 'remote', 'add', 'origin', origin);
    await git(temp, 'clone', '-q', origin, project);
  });
  afterAll(async () => {
    Object.assign(runnerConfig, original);
    await Promise.all(temps.map((t) => fs.rm(t, { recursive: true, force: true })));
  });

  const push = async (file: string) => {
    await fs.writeFile(path.join(elsewhere, file), 'from elsewhere');
    await git(elsewhere, 'add', '.');
    await git(elsewhere, 'commit', '-q', '-m', file);
    await git(elsewhere, 'push', '-q', 'origin', 'main');
    return git(elsewhere, 'rev-parse', 'HEAD');
  };
  const input = { baseRef: 'HEAD', fetchBase: { connection: null } };
  // A local repository stands in for the server; the product allows https and ssh only.
  const fresh = (extra: object = {}) =>
    freshBase({ path: project, ...input, ...extra }, { protocols: 'file' });

  it('starts the worktree from what was pushed after the clone, and leaves the folder alone', async () => {
    const before = await git(project, 'rev-parse', 'HEAD');
    const pushed = await push('new.txt');
    const base = await fresh();
    expect(base).toEqual({ baseRef: pushed, notes: [] });
    const run = await prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: project,
      provider: 'claude',
      prompt: 'fixture',
      model: '',
      skillIds: [],
      skills: [],
      baseRef: base.baseRef!,
    });
    expect(await fs.readFile(path.join(run.cwd, 'new.txt'), 'utf8')).toBe('from elsewhere');
    expect((await run.diff()).text).toBe('');
    await run.release();
    expect(await git(project, 'rev-parse', 'HEAD')).toBe(before);
    expect(await git(project, 'status', '--porcelain')).toBe('');
  });

  it('fetches for several runs at once', async () => {
    const pushed = await push('many.txt');
    const bases = await Promise.all([fresh(), fresh(), fresh()]);
    expect(bases).toEqual(Array(3).fill({ baseRef: pushed, notes: [] }));
  });

  it('keeps commits only the folder has, and says so', async () => {
    await git(project, 'commit', '-q', '--allow-empty', '-m', 'local');
    await push('other.txt');
    const base = await fresh();
    expect(base.baseRef).toBeUndefined();
    expect(base.notes.join()).toContain('not on origin/main');
  });

  it('goes on from the last known code when the fetch fails, without showing the address', async () => {
    const known = await git(project, 'rev-parse', 'origin/main');
    await git(project, 'config', 'remote.origin.url', '/nowhere/tok-sentinel.git');
    const base = await fresh();
    expect(base.baseRef).toBe(known);
    expect(base.notes.join()).toContain('Could not fetch origin');
    expect(base.notes.join()).not.toContain('tok-sentinel');
    // A connection for another server is not used, and does not stop the run either.
    const connection = { name: 'Work', kind: 'github_token', credentialRef: 'X' };
    const other = await fresh({ fetchBase: { connection } });
    expect(other.notes.join()).toContain('not for the server');
  });

  it('says when the branch follows nothing on origin', async () => {
    await git(project, 'switch', '-q', '-c', 'mine');
    expect((await fresh()).notes.join()).toContain('follows no branch');
  });

  it('does nothing for other runs', async () => {
    await push('ignored.txt');
    for (const extra of [
      { fetchBase: undefined },
      { worktree: project },
      { runInPlace: true },
      { baseRef: 'main' },
    ])
      expect(await fresh(extra)).toEqual({ notes: [] });
    const empty = path.join(path.dirname(project), 'empty');
    await fs.mkdir(empty);
    expect(await fresh({ path: empty })).toEqual({ notes: [] });
  });
});
