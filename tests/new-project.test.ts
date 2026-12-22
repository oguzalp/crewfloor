import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { defaultProjectPath, folderName, newProjectSchema } from '../packages/shared/src';
import { runnerConfig } from '../apps/runner/src/config';
import { exec, prepareWorkspace } from '../apps/runner/src/workspace';
import { createProjectFolder } from '../apps/runner/src/new-project';
import { folderTaken } from '../apps/api/src/service';

let temp: string;
let root: string;
const original = { ...runnerConfig };
beforeAll(async () => {
  temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-new-')));
  root = path.join(temp, 'projects');
  await fs.mkdir(root);
  runnerConfig.roots = [root];
  runnerConfig.state = path.join(temp, 'state');
  runnerConfig.worktrees = path.join(temp, 'worktrees');
});
afterAll(async () => {
  Object.assign(runnerConfig, original);
  await fs.rm(temp, { recursive: true, force: true });
});

const command = (name: string, folder = path.join(root, name), achieve = 'Reach 100 readers') => ({
  projectId: randomUUID(),
  name,
  achieve,
  path: folder,
});

describe('new project folder (#158)', () => {
  it('names the folder in plain ASCII, Turkish letters included', () => {
    expect(folderName('Müşteri Araştırması')).toBe('musteri-arastirmasi');
    expect(folderName('IĞDIR İşleri / 2027')).toBe('igdir-isleri-2027');
    expect(folderName('Straße & Café')).toBe('strasse-cafe');
    expect(folderName('日本')).toBe('project');
    expect(folderName(`${'a'.repeat(59)} b`)).toBe('a'.repeat(59));
    expect(defaultProjectPath(['/srv/work/', '/other'], 'My App')).toBe('/srv/work/my-app');
    expect(defaultProjectPath([], 'My App')).toBeNull();
  });

  it('refuses a path with .. and folds the name to one line', () => {
    expect(newProjectSchema.parse({ name: ' A \n B ' }).name).toBe('A B');
    expect(newProjectSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(newProjectSchema.safeParse({ name: 'x', path: '/a/../b' }).success).toBe(false);
    expect(newProjectSchema.safeParse({ name: 'x', path: 'relative' }).success).toBe(false);
  });

  it('makes exactly the two files, and a repeated command succeeds', async () => {
    const p = command('blog');
    await createProjectFolder(p);
    await createProjectFolder(p);
    expect((await fs.readdir(p.path)).sort()).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(await fs.readFile(path.join(p.path, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');
    const agents = await fs.readFile(path.join(p.path, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('# blog');
    expect(agents).toContain('Reach 100 readers');
    expect((await fs.stat(p.path)).mode & 0o777).toBe(0o755);
    expect((await fs.readdir(root)).filter((x) => x.startsWith('.crewfloor-new-'))).toEqual([]);
  });

  it('never writes to a folder that exists, an empty one included', async () => {
    const target = path.join(root, 'taken');
    await fs.mkdir(target);
    await expect(createProjectFolder(command('taken'))).rejects.toThrow('already exists');
    expect(await fs.readdir(target)).toEqual([]);
  });

  it('refuses a folder outside the roots, through a symlink, without a parent or in a repository', async () => {
    const outside = path.join(temp, 'outside');
    await fs.mkdir(outside);
    await fs.symlink(outside, path.join(root, 'link'));
    for (const folder of [path.join(outside, 'a'), path.join(root, 'link', 'a')])
      await expect(createProjectFolder(command('a', folder))).rejects.toThrow(
        'outside PROJECT_ROOTS',
      );
    expect(await fs.readdir(outside)).toEqual([]);
    await expect(
      createProjectFolder(command('b', path.join(root, 'missing', 'b'))),
    ).rejects.toThrow('does not exist');
    await exec('git', ['init', path.join(root, 'repo')]);
    await expect(createProjectFolder(command('c', path.join(root, 'repo', 'c')))).rejects.toThrow(
      'inside a Git repository',
    );
    expect(await fs.readdir(path.join(root, 'repo'))).toEqual(['.git']);
  });
});

describe('runs in the project folder (#158)', () => {
  const launch = (folder: string, extra: object = {}) =>
    prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: folder,
      provider: 'claude',
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [],
      ...extra,
    });
  const skill = (body: string) => ({
    skills: [{ slug: 'tone', content: `---\nname: tone\ndescription: Tone\n---\n${body}\n` }],
  });
  const folder = async (name: string) => {
    const dir = path.join(root, name);
    await fs.mkdir(dir);
    return dir;
  };
  const commit = async (dir: string) => {
    await exec('git', ['-C', dir, 'add', '.']);
    await exec('git', [
      ...['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid'],
      ...['commit', '-m', 'fixture'],
    ]);
  };

  it('replaces its own copy of a library skill that changed, and keeps an edited one', async () => {
    const dir = await folder('skills');
    const file = path.join(dir, '.claude/skills/tone/SKILL.md');
    await (await launch(dir, skill('v1'))).release();
    await (await launch(dir, skill('v2'))).release();
    expect(await fs.readFile(file, 'utf8')).toContain('v2');
    await fs.writeFile(file, 'edited by hand');
    await expect(launch(dir, skill('v3'))).rejects.toThrow('Skill collision');
    expect(await fs.readFile(file, 'utf8')).toBe('edited by hand');
    // The refused run gave the folder's lock back.
    await (await launch(dir)).release();
  });

  it('runs in a repository that has no commit yet', async () => {
    const dir = await folder('unborn');
    await exec('git', ['init', dir]);
    const run = await launch(dir);
    expect(run.cwd).toBe(dir);
    expect((await run.diff()).text).toContain('No commit');
    await run.release();
    await expect(launch(dir, { baseRef: 'develop' })).rejects.toThrow();
  });

  it('stays in the folder with Git and shows what the run changed', async () => {
    const dir = await folder('in-place');
    await exec('git', ['init', dir]);
    await fs.writeFile(path.join(dir, 'a.txt'), 'start');
    await commit(dir);
    const run = await launch(dir, { runInPlace: true });
    expect(run.cwd).toBe(dir);
    await expect(launch(dir, { runInPlace: true })).rejects.toThrow('active or unreconciled');
    await fs.writeFile(path.join(dir, 'a.txt'), 'written by the run');
    await commit(dir);
    expect((await run.diff()).text).toContain('+written by the run');
    await run.release();
    // A continuation starts from the commit it finds.
    const next = await launch(dir, { runInPlace: true, worktree: dir });
    expect((await next.diff()).text).toBe('');
    await next.release();
    await expect(launch(dir, { runInPlace: true, baseRef: 'other' })).rejects.toThrow(
      'another Git ref',
    );
    // Without the setting the same project gets a worktree, as before.
    const isolated = await launch(dir);
    expect(isolated.cwd).not.toBe(dir);
    await isolated.release();
  });
});

describe('one writer per project folder (#158)', () => {
  const run = (projectId: string, provider = 'claude', readOnly = false) => ({
    projectId,
    provider,
    input: { readOnly },
  });
  it('waits for a writer, shares between readers and ignores runs without a folder', () => {
    expect(folderTaken(run('a'), [run('a')])).toBe(true);
    expect(folderTaken(run('a'), [run('b')])).toBe(false);
    expect(folderTaken(run('a'), [run('a', 'openrouter')])).toBe(false);
    expect(folderTaken(run('a', 'openrouter'), [run('a')])).toBe(false);
    expect(folderTaken(run('a', 'claude', true), [run('a', 'claude', true)])).toBe(false);
    expect(folderTaken(run('a', 'claude', true), [run('a')])).toBe(true);
    expect(folderTaken(run('a'), [run('a', 'claude', true)])).toBe(true);
  });
});
