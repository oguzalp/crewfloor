import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  listProjectSkills,
  measureClaudeMd,
  projectFilesReport,
  projectRemote,
} from '../apps/runner/src/project-files';

let root: string;
const at = (...parts: string[]) => path.join(root, ...parts);
const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-project-files-'));
  await write(at('outside.md'), 'secret\n'.repeat(500));
  await write(
    at('projects/app/CLAUDE.md'),
    [
      'Read @docs/rules.md and @docs/rules.md again.',
      'Skip @~/home.md @../../outside.md @link.md @missing.md @docs',
      'Code `@docs/code.md` is not an import; mail a@docs/rules.md neither.',
      '```\n@docs/code.md\n```',
      '',
    ].join('\n'),
  );
  await write(at('projects/app/docs/rules.md'), 'one\ntwo\n');
  await write(at('projects/app/docs/code.md'), 'x'.repeat(1000));
  await fs.symlink(at('outside.md'), at('projects/app/link.md'));
  await write(at('projects/app/.claude/skills/review-pr/SKILL.md'), '---\nname: review-pr\n---\n');
  await write(at('projects/app/.agents/skills/traps/SKILL.md'), '---\nname: traps\n---\n');
  await fs.mkdir(at('projects/app/.claude/skills/no-skill-file'), { recursive: true });
  await fs.mkdir(at('projects/app/.claude/skills/escape'), { recursive: true });
  await fs.symlink(at('outside.md'), at('projects/app/.claude/skills/escape/SKILL.md'));
  await fs.mkdir(at('projects/empty'));
  await fs.mkdir(at('projects/escape'));
  await fs.symlink(at('outside.md'), at('projects/escape/CLAUDE.md'));
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

describe('CLAUDE.md measure (#145d)', () => {
  const roots = () => [at('projects')];

  it('counts CLAUDE.md plus each import inside the project once', async () => {
    const main = await fs.readFile(at('projects/app/CLAUDE.md'), 'utf8');
    expect(await measureClaudeMd(at('projects/app'), roots())).toEqual({
      lines: 6 + 2,
      characters: main.length + 'one\ntwo\n'.length,
    });
  });

  it('returns null without CLAUDE.md or when it escapes through a symlink', async () => {
    expect(await measureClaudeMd(at('projects/empty'), roots())).toBeNull();
    expect(await measureClaudeMd(at('projects/escape'), roots())).toBeNull();
  });

  it('skips a broken or outside project with an error and reports the rest', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const report = await projectFilesReport(
      [
        { id: id(1), path: at('projects/gone') },
        { id: id(2), path: root },
        { id: id(3), path: at('projects/app') },
        { id: id(4), path: at('projects/empty') },
      ],
      roots(),
    );
    expect(report.projects).toEqual([
      { projectId: id(3), lines: 8, characters: expect.any(Number) },
    ]);
    expect(report.errors).toHaveLength(2);
    expect(report.errors[1]).toContain('outside PROJECT_ROOTS');
    expect(report.remotes.map((x) => [x.projectId, x.server])).toEqual([
      [id(3), null],
      [id(4), null],
    ]);
    expect(report.skills).toEqual([{ projectId: id(3), slugs: ['review-pr', 'traps'] }]);
  });

  it('reports where origin is without the sign-in in it, and asks for that host only (#276)', async () => {
    const asked: string[] = [];
    const remote = async (url: string) => {
      const dir = at('projects/' + Buffer.from(url).toString('hex').slice(-40));
      await fs.mkdir(dir);
      execFileSync('git', ['init', '-q', dir]);
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
      return projectRemote(dir, roots(), async (host) => asked.push(host) > 0);
    };
    const known = { hostToken: true, path: 'acme/app' };
    const secret = 'https://x-token:s3cret@github.com/Acme/App.git';
    expect(await remote(secret)).toEqual({ ...known, server: 'github.com', host: 'github' });
    expect(await remote('git@bitbucket.org:acme/app.git')).toEqual({
      ...known,
      server: 'bitbucket.org',
      host: 'bitbucket',
    });
    expect(await remote('ssh://git@git.acme.io:2222/grp/app.git')).toEqual({
      server: 'git.acme.io',
      host: null,
      path: null,
      hostToken: false,
    });
    expect(asked).toEqual(['github', 'bitbucket']);
  });

  it('lists the skills a project ships, inside the project only (#25)', async () => {
    expect(await listProjectSkills(at('projects/app'), roots())).toEqual(['review-pr', 'traps']);
    expect(await listProjectSkills(at('projects/empty'), roots())).toEqual([]);
  });
});
