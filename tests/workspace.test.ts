import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { exec, githubRepo, validateProject, prepareWorkspace } from '../apps/runner/src/workspace';
import { parseDiff } from '../packages/shared/src/index';
import { runnerConfig } from '../apps/runner/src/config';
let temp: string;
const originalRoots = runnerConfig.roots;
const originalState = runnerConfig.state;
const originalWorktrees = runnerConfig.worktrees;
beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-test-'));
  runnerConfig.roots = [temp];
  runnerConfig.state = path.join(temp, 'state');
  runnerConfig.worktrees = path.join(temp, 'worktrees');
});
afterAll(async () => {
  runnerConfig.roots = originalRoots;
  runnerConfig.state = originalState;
  runnerConfig.worktrees = originalWorktrees;
  await fs.rm(temp, { recursive: true, force: true });
});
describe('workspace protection', () => {
  it('rejects project paths and symlinks outside registered roots', async () => {
    await fs.symlink('/etc', path.join(temp, 'escape'));
    await expect(validateProject(path.join(temp, 'escape'))).rejects.toThrow('outside');
  });
  it('isolates Git work and preserves uncommitted changes', async () => {
    const repo = path.join(temp, 'git');
    await fs.mkdir(repo);
    await exec('git', ['init', repo]);
    await fs.writeFile(path.join(repo, 'file.txt'), 'committed');
    await exec('git', ['-C', repo, 'add', '.']);
    await exec('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'fixture',
    ]);
    await fs.writeFile(path.join(repo, 'file.txt'), 'dirty original');
    const run = await prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'codex',
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [],
    });
    expect(await fs.readFile(path.join(run.cwd, 'file.txt'), 'utf8')).toBe('committed');
    await fs.writeFile(path.join(run.cwd, 'file.txt'), 'agent edit');
    expect((await run.diff()).text).toContain('+agent edit');
    expect(await fs.readFile(path.join(repo, 'file.txt'), 'utf8')).toBe('dirty original');
    await run.release();
  });
  it('shows new files as Git does and cuts a huge diff instead of failing (#177)', async () => {
    const repo = path.join(temp, 'big');
    await fs.mkdir(repo);
    await exec('git', ['init', repo]);
    await fs.writeFile(path.join(repo, 'big.txt'), 'x\n');
    await exec('git', ['-C', repo, 'add', '.']);
    const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];
    await exec('git', ['-C', repo, ...who, 'commit', '-m', 'fixture']);
    // A user's own setting that would change the format.
    await exec('git', ['-C', repo, 'config', 'diff.noprefix', 'true']);
    const run = await prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'claude',
      prompt: 'x',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [],
    } as any);
    await fs.writeFile(path.join(run.cwd, 'big.txt'), 'y\n');
    await fs.writeFile(path.join(run.cwd, 'ü note.md'), 'one\ntwo\n');
    await fs.writeFile(path.join(run.cwd, 'logo.bin'), Buffer.from([1, 0, 2]));
    const small = await run.diff();
    expect(small.truncated).toBe(false);
    expect(
      parseDiff(small.text)!.map((f) => [f.path, f.status, f.added, f.removed, f.binary]),
    ).toEqual([
      ['big.txt', 'modified', 1, 1, false],
      ['logo.bin', 'added', 0, 0, true],
      ['ü note.md', 'added', 2, 0, false],
    ]);
    await fs.writeFile(path.join(run.cwd, 'big.txt'), 'a long line of text\n'.repeat(150000));
    const huge = await run.diff();
    expect(huge.truncated).toBe(true);
    expect(huge.text.length).toBe(500000);
    expect(parseDiff(huge.text)![0]!.path).toBe('big.txt');
    await run.release();
  });
  it('keeps committed work in the diff, also after a continuation (#21)', async () => {
    const repo = path.join(temp, 'git21');
    await fs.mkdir(repo);
    await exec('git', ['init', repo]);
    const commit = (dir: string, message: string) =>
      exec('git', [
        '-C',
        dir,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-am',
        message,
      ]);
    await fs.writeFile(path.join(repo, 'a.txt'), 'start');
    await exec('git', ['-C', repo, 'add', '.']);
    await commit(repo, 'fixture');
    const launch = (worktree?: string) =>
      prepareWorkspace({
        id: randomUUID(),
        projectId: randomUUID(),
        path: repo,
        provider: 'codex',
        prompt: 'fixture',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
        skills: [],
        ...(worktree ? { worktree } : {}),
      });
    const run = await launch();
    await exec('git', ['-C', run.cwd, 'checkout', '-b', 'alp-1-feature']);
    await fs.writeFile(path.join(run.cwd, 'a.txt'), 'committed by agent');
    await commit(run.cwd, 'agent work');
    expect((await run.diff()).text).toContain('+committed by agent');
    await run.release();
    const next = await launch(run.cwd);
    await fs.writeFile(path.join(next.cwd, 'b.txt'), 'new');
    const { text } = await next.diff();
    expect(text).toContain('+committed by agent');
    expect(text).toContain('+++ b/b.txt');
    await next.release();
  });
  it('keeps worktrees outside the state dir and resumes legacy ones (#19)', async () => {
    const repo = path.join(temp, 'git19');
    await fs.mkdir(repo);
    await exec('git', ['init', repo]);
    await fs.writeFile(path.join(repo, 'a.txt'), 'a');
    await exec('git', ['-C', repo, 'add', '.']);
    await exec('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'fixture',
    ]);
    const launch = (worktree?: string) =>
      prepareWorkspace({
        id: randomUUID(),
        projectId: randomUUID(),
        path: repo,
        provider: 'codex',
        prompt: 'fixture',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
        skills: [],
        ...(worktree ? { worktree } : {}),
      });
    const run = await launch();
    const root = await fs.realpath(runnerConfig.worktrees);
    expect(
      run.cwd.startsWith(root + path.sep) || run.cwd.startsWith(runnerConfig.worktrees + path.sep),
    ).toBe(true);
    expect(run.cwd.startsWith(runnerConfig.state)).toBe(false);
    await run.release();
    const legacy = path.join(runnerConfig.state, 'worktrees', 'old-run');
    await fs.mkdir(legacy, { recursive: true });
    const resumed = await launch(legacy);
    await resumed.release();
    const elsewhere = path.join(temp, 'elsewhere');
    await fs.mkdir(elsewhere);
    await expect(launch(elsewhere)).rejects.toThrow('Invalid continuation worktree');
  });
  it('installs skills where each runtime looks for them', async () => {
    const content = '---\nname: lint\ndescription: Lint\n---\nBody';
    for (const [provider, dir] of [
      ['claude', '.claude'],
      ['codex', '.agents'],
    ] as const) {
      const repo = path.join(temp, 'install-' + provider);
      await fs.mkdir(repo);
      const run = await prepareWorkspace({
        id: randomUUID(),
        projectId: randomUUID(),
        path: repo,
        provider,
        prompt: 'fixture',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
        skills: [{ slug: 'lint', content }],
      });
      expect(await fs.readFile(path.join(run.cwd, dir, 'skills/lint/SKILL.md'), 'utf8')).toBe(
        content,
      );
      await run.release();
    }
  });
  it("leaves Crewfloor's own skill copies out of the run's changes", async () => {
    const repo = path.join(temp, 'git-skill-diff');
    await fs.mkdir(repo);
    const git = (...args: string[]) => exec('git', ['-C', repo, ...args]);
    await git('init', '-b', 'main');
    await git('config', 'user.email', 'fixture@example.invalid');
    await git('config', 'user.name', 'Fixture');
    await fs.writeFile(path.join(repo, 'README.md'), 'Fixture');
    await git('add', '.');
    await git('commit', '-m', 'Start');
    const content = '---\nname: lint\ndescription: Lint\n---\nBody';
    const run = await prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'claude',
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [{ slug: 'lint', content }],
    });
    const skill = '.claude/skills/lint/SKILL.md';
    await fs.writeFile(path.join(run.cwd, 'made.txt'), 'by the agent');
    const diff = await run.diff();
    expect(diff.files).toEqual(['made.txt']);
    expect(diff.text).not.toContain('SKILL.md');
    // Once the agent edits it, it is a change like any other.
    await fs.appendFile(path.join(run.cwd, skill), ' edited');
    expect((await run.diff()).files).toEqual([skill, 'made.txt']);
    await run.release();
  });
  it('keeps a skill the project ships and reports it instead of failing (#25)', async () => {
    const repo = path.join(temp, 'git25');
    await fs.mkdir(path.join(repo, '.claude/skills/review'), { recursive: true });
    await exec('git', ['init', repo]);
    const own = '---\nname: review\ndescription: Project\n---\nProject copy';
    await fs.writeFile(path.join(repo, '.claude/skills/review/SKILL.md'), own);
    await exec('git', ['-C', repo, 'add', '.']);
    await exec('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'fixture',
    ]);
    const run = await prepareWorkspace({
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'claude',
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [
        { slug: 'review', content: '---\nname: review\ndescription: Library\n---\nLibrary' },
      ],
    });
    expect(run.projectSkills).toEqual(['review']);
    expect(await fs.readFile(path.join(run.cwd, '.claude/skills/review/SKILL.md'), 'utf8')).toBe(
      own,
    );
    await run.release();
  });
  it('locks non-Git folders and detects skill export collisions', async () => {
    const repo = path.join(temp, 'plain');
    await fs.mkdir(repo);
    const input = {
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'claude' as const,
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [
        { slug: 'review', content: '---\nname: review\ndescription: Review\n---\nOriginal' },
      ],
    };
    const run = await prepareWorkspace(input);
    await expect(prepareWorkspace({ ...input, id: randomUUID() })).rejects.toThrow(
      'active or unreconciled',
    );
    await run.release();
    // Only a copy that is no longer the one Crewfloor wrote collides (#158).
    await fs.appendFile(path.join(repo, '.claude/skills/review/SKILL.md'), ' edited by hand');
    await expect(
      prepareWorkspace({
        ...input,
        id: randomUUID(),
        skills: [{ slug: 'review', content: input.skills[0].content + ' changed' }],
      }),
    ).rejects.toThrow('collision');
  });
  it('lets read-only branch runs share a folder, never with a run that holds it alone (#139)', async () => {
    const repo = path.join(temp, 'shared');
    await fs.mkdir(repo);
    const input = {
      id: randomUUID(),
      projectId: randomUUID(),
      path: repo,
      provider: 'claude' as const,
      prompt: 'fixture',
      model: '',
      baseRef: 'HEAD',
      skillIds: [],
      skills: [{ slug: 'qa', content: '---\nname: qa\ndescription: QA\n---\nSame' }],
    };
    const a = await prepareWorkspace({ ...input, readOnly: true });
    const b = await prepareWorkspace({ ...input, id: randomUUID(), readOnly: true });
    await expect(prepareWorkspace({ ...input, id: randomUUID() })).rejects.toThrow(
      'active or unreconciled',
    );
    await a.release();
    await b.release();
    const writer = await prepareWorkspace({ ...input, id: randomUUID() });
    await expect(prepareWorkspace({ ...input, id: randomUUID(), readOnly: true })).rejects.toThrow(
      'active or unreconciled',
    );
    await writer.release();
  });
});

describe('GitHub repository of a run', () => {
  it('reads owner/name from origin and never returns anything else from the URL', async () => {
    const repo = path.join(temp, 'origin');
    await exec('git', ['init', repo]);
    expect(await githubRepo(repo)).toBeUndefined();
    await exec('git', ['-C', repo, 'remote', 'add', 'origin', 'git@github.com:acme/app.git']);
    for (const url of [
      'git@github.com:acme/app.git',
      'ssh://git@github.com/acme/app',
      'https://github.com/acme/app.git',
      'https://x-access-token:secret@github.com/acme/app/',
    ]) {
      await exec('git', ['-C', repo, 'remote', 'set-url', 'origin', url]);
      expect(await githubRepo(repo)).toBe('acme/app');
    }
    for (const url of ['https://gitlab.com/acme/app', 'https://evil.test/github.com/acme/app']) {
      await exec('git', ['-C', repo, 'remote', 'set-url', 'origin', url]);
      expect(await githubRepo(repo)).toBeUndefined();
    }
  });
});
