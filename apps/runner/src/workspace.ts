import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseSkill, type RunInput } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
export const exec = promisify(execFile);
export const within = (root: string, p: string) => p === root || p.startsWith(root + path.sep);
export async function validateProject(input: string, roots = runnerConfig.roots) {
  const real = await fs.realpath(input);
  let allowed = false;
  for (const root of roots) {
    try {
      if (within(await fs.realpath(root), real)) allowed = true;
    } catch {
      /* Best-effort discovery or cleanup: unavailable sources are skipped. */
    }
  }
  if (!allowed)
    throw new Error('Project is outside PROJECT_ROOTS; add its parent in the host .env');
  if (!(await fs.stat(real)).isDirectory()) throw new Error('Project must be a directory');
  return real;
}
/**
 * `owner/name` of a GitHub `origin`, so the control plane knows which pull request URLs belong to
 * a run. Only that pair is returned: a remote URL can carry a token.
 */
export async function githubRepo(cwd: string) {
  const found = (await originUrl(cwd))?.match(
    /^(?:https:\/\/(?:[^/@]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/,
  );
  return found?.[1];
}
/** `origin` as Git has it. It can carry a token: never log or send it. */
export async function originUrl(cwd: string) {
  try {
    const { stdout } = await exec('git', ['-C', cwd, 'remote', 'get-url', 'origin']);
    return stdout.trim();
  } catch {
    return undefined; // Not a Git folder, or no origin: the run goes ahead without it.
  }
}
/** Where a continuation may resume: the worktree root, plus the pre-#19 one inside the state dir. */
async function worktreeRoots() {
  const roots = [runnerConfig.worktrees, path.join(runnerConfig.state, 'worktrees')];
  const real = await Promise.all(roots.map((r) => fs.realpath(r).catch(() => null)));
  return real.filter((r): r is string => r !== null);
}

/**
 * Takes the working folder's lock. A run holds it alone; #139: the read-only branches of a
 * parallel step share it with each other, never with a run that holds it alone. Each side writes
 * its own file first and then looks for the other kind, so of two racing runs at least one sees
 * the other and backs out.
 */
async function lockFolder(cwd: string, input: RunInput) {
  const dir = path.join(runnerConfig.state, 'locks');
  const key = Buffer.from(cwd).toString('base64url');
  const owner = JSON.stringify({ pid: process.pid, runId: input.id });
  const busy = () => new Error('This working folder has an active or unreconciled run');
  const lock = path.join(dir, input.readOnly ? `${key}.${input.id}.read` : `${key}.lock`);
  try {
    await fs.writeFile(lock, owner, { flag: 'wx', mode: 0o600 });
  } catch {
    throw busy();
  }
  const held = input.readOnly
    ? await fs.access(path.join(dir, `${key}.lock`)).then(
        () => true,
        () => false,
      )
    : (await fs.readdir(dir)).some((f) => f.startsWith(`${key}.`) && f.endsWith('.read'));
  if (held) {
    await fs.unlink(lock);
    throw busy();
  }
  return lock;
}

/**
 * #158: the hashes of the skill copies Crewfloor wrote to a file, newest first. In a folder that
 * runs share, a library skill that changed since the last run may then replace its own old copy,
 * while a file somebody else wrote or edited is left alone.
 */
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const copiesFile = (target: string) =>
  path.join(runnerConfig.state, 'skill-copies', `${sha256(target)}.json`);
const ownCopies = async (target: string): Promise<string[]> => {
  try {
    const hashes: unknown = JSON.parse(await fs.readFile(copiesFile(target), 'utf8'));
    return Array.isArray(hashes) ? hashes.filter((x) => typeof x === 'string') : [];
  } catch {
    return []; // No record, or a damaged one: treated as somebody else's file.
  }
};
/** Recorded before the write, so a crash in between never makes our copy look foreign. */
async function recordCopy(target: string, content: string) {
  const file = copiesFile(target);
  const hashes = [...new Set([sha256(content), ...(await ownCopies(target))])].slice(0, 5);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(hashes), { mode: 0o600 });
}

/** An unchanged skill copy of Crewfloor's own: no work of the run, so its diff leaves it out. */
async function isOwnCopy(cwd: string, file: string) {
  if (!/^\.(claude|agents)\/skills\/[^/]+\/SKILL\.md$/.test(file)) return false;
  const target = path.join(cwd, file);
  const now = await fs.readFile(target, 'utf8').catch(() => null);
  return now !== null && (await ownCopies(target)).includes(sha256(now));
}

/** The commit a folder is at; null in a repository without one. */
const headOf = (cwd: string) =>
  exec('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then(
    ({ stdout }) => stdout.trim(),
    () => null,
  );

/** A skill file; another branch run in the same folder may have written the same one just now. */
async function writeSkill(target: string, content: string) {
  try {
    await fs.writeFile(target, content, { flag: 'wx' });
  } catch (e: any) {
    if (e.code !== 'EEXIST' || (await fs.readFile(target, 'utf8')) !== content) throw e;
  }
}

export async function prepareWorkspace(input: RunInput) {
  const project = await validateProject(input.path);
  await fs.mkdir(path.join(runnerConfig.state, 'locks'), { recursive: true });
  let cwd = project;
  let isGit = false;
  // #21: the commit the run started from, so the diff keeps changes the agent committed.
  let base: string | null = null;
  try {
    await exec('git', ['-C', project, 'rev-parse', '--show-toplevel']);
    isGit = true;
  } catch {
    /* Best-effort discovery or cleanup: unavailable sources are skipped. */
  }
  // #158: a repository without a commit has nothing to cut a worktree from: its runs work in the
  // folder, as in a plain one.
  const head = isGit ? await headOf(project) : null;
  const inPlace =
    input.runInPlace || (isGit && !head && (!input.baseRef || input.baseRef === 'HEAD'));
  if (input.worktree) {
    const target = await fs.realpath(input.worktree);
    if (target !== project && !(await worktreeRoots()).some((r) => within(r, target)))
      throw new Error('Invalid continuation worktree');
    cwd = target;
  } else if (isGit && inPlace) {
    if (input.baseRef && input.baseRef !== 'HEAD')
      throw new Error(
        "This project's runs work in its folder, so a run cannot start from another Git ref",
      );
  } else if (isGit) {
    const ref = input.baseRef || 'HEAD';
    if (ref.startsWith('-')) throw new Error('Invalid Git ref');
    const { stdout } = await exec('git', [
      '-C',
      project,
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${ref}^{commit}`,
    ]);
    cwd = path.join(runnerConfig.worktrees, input.id);
    await fs.mkdir(path.dirname(cwd), { recursive: true });
    await exec('git', [
      '-C',
      project,
      'worktree',
      'add',
      '-b',
      `crewfloor/${input.id}`,
      cwd,
      stdout.trim(),
    ]);
    base = stdout.trim();
  }
  // A run in the project's own folder shows what changed since it started, a continuation too: other
  // runs may have committed there in between.
  if (isGit && cwd === project) base = await headOf(cwd);
  const baseFile = path.join(
    runnerConfig.state,
    'bases',
    Buffer.from(cwd).toString('base64url') + '.base',
  );
  if (base) {
    await fs.mkdir(path.dirname(baseFile), { recursive: true });
    await fs.writeFile(baseFile, base, { mode: 0o600 });
  } else if (isGit && input.worktree)
    base = (await fs.readFile(baseFile, 'utf8').catch(() => '')).trim() || null;
  const lock = await lockFolder(cwd, input);
  // #25: library skills a new worktree already has from the project's own commit; it keeps those.
  const projectSkills: string[] = [];
  const fresh = isGit && !input.worktree;
  try {
    for (const skill of input.skills || []) {
      const { slug } = parseSkill(skill.content);
      const base = path.join(cwd, input.provider === 'codex' ? '.agents' : '.claude', 'skills');
      const target = path.join(base, slug, 'SKILL.md');
      // Resolve every existing ancestor before writing: prevent symlink escapes.
      let ancestor = path.dirname(target);
      while (true) {
        try {
          const real = await fs.realpath(ancestor);
          if (!within(cwd, real)) throw new Error('Skill directory escapes the working folder');
          break;
        } catch (e: any) {
          if (e.code !== 'ENOENT') throw e;
          ancestor = path.dirname(ancestor);
        }
      }
      try {
        if ((await fs.lstat(target)).isSymbolicLink())
          throw new Error(`Skill collision: ${slug} is a symlink. Import a separate library copy.`);
        const old = await fs.readFile(target, 'utf8');
        if (old !== skill.content && fresh) {
          projectSkills.push(slug);
          continue;
        }
        if (old !== skill.content && (await ownCopies(target)).includes(sha256(old))) {
          await recordCopy(target, skill.content);
          await fs.writeFile(target, skill.content);
          continue;
        }
        if (old !== skill.content)
          throw new Error(
            `Skill collision: ${slug}. Rename the library copy or resolve the project skill before retrying.`,
          );
      } catch (e: any) {
        if (e.code !== 'ENOENT') throw e;
        await fs.mkdir(path.dirname(target), { recursive: true });
        await recordCopy(target, skill.content);
        await writeSkill(target, skill.content);
      }
    }
  } catch (e) {
    await fs.unlink(lock);
    throw e;
  }
  return {
    cwd,
    projectSkills,
    release: () => fs.unlink(lock).catch(() => {}),
    /** Whether there is a commit to compare with; without one `diff` only says so. */
    comparable: isGit && !(cwd === project && !base),
    diff: async () => {
      if (!isGit) return { text: 'Non-Git workspace: no Git diff available', files: [] };
      if (cwd === project && !base)
        return { text: 'No commit to compare with yet: no Git diff available', files: [] };
      // Against the start commit: committed and uncommitted work both show (#21).
      const from = base && /^[0-9a-f]{7,64}$/.test(base) ? base : 'HEAD';
      return changes(cwd, from);
    },
  };
}

/** Git output cut at `max` bytes: a huge diff is shown in part and never fails a finished run. */
async function gitOutput(cwd: string, args: string[], max: number) {
  try {
    const { stdout } = await exec('git', ['-C', cwd, ...args], {
      maxBuffer: max,
      // It also runs while the agent works, whose own Git commands must not meet its lock (#225).
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    return { text: stdout, cut: false };
  } catch (e: any) {
    if (e.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw e;
    return { text: String(e.stdout ?? ''), cut: true };
  }
}

const DIFF_MAX = 500000;
const UNTRACKED_MAX = 30;

/** An untracked file as Git would show it once added; big and binary ones only by name. */
async function untrackedDiff(cwd: string, file: string) {
  const head = `diff --git a/${file} b/${file}\nnew file mode 100644\n`;
  const full = path.join(cwd, file);
  const stat = await fs.lstat(full);
  if (!stat.isFile() || stat.size >= 100000) return { text: head, cut: stat.isFile() };
  const content = await fs.readFile(full, 'utf8');
  if (content.includes('\0'))
    return { text: `${head}Binary files /dev/null and b/${file} differ\n`, cut: false };
  if (!content) return { text: head, cut: false };
  const open = !content.endsWith('\n');
  const lines = (open ? content : content.slice(0, -1)).split('\n');
  return {
    text:
      `${head}--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n` +
      `${lines.map((x) => '+' + x).join('\n')}\n${open ? '\\ No newline at end of file\n' : ''}`,
    cut: false,
  };
}

/** #279: files whose changes are in no commit yet, without Crewfloor's own skill copies. */
export async function uncommittedFiles(cwd: string) {
  const lists = await Promise.all(
    [
      ['diff', '--name-only', '-z', 'HEAD', '--'],
      ['ls-files', '--others', '--exclude-standard', '-z'],
    ].map((args) => gitOutput(cwd, args, 1024 * 1024)),
  );
  const files: string[] = [];
  for (const file of lists.flatMap((x) => x.text.split('\0')).filter(Boolean))
    if (!(await isOwnCopy(cwd, file))) files.push(file);
  return files;
}

/** Everything that changed in `cwd` since the commit `from`, untracked files included, without Crewfloor's skills. */
async function changes(cwd: string, from: string) {
  // The user's own Git config must not change the format the app reads (#177).
  const diff = await gitOutput(
    cwd,
    [
      ...['-c', 'core.quotePath=false', 'diff', from, '--no-ext-diff', '--no-color'],
      ...['--src-prefix=a/', '--dst-prefix=b/', '--'],
    ],
    2 * 1024 * 1024,
  );
  const untracked = await gitOutput(
    cwd,
    ['ls-files', '--others', '--exclude-standard', '-z'],
    1024 * 1024,
  );
  const files: string[] = [];
  for (const file of untracked.text.split('\0').filter(Boolean))
    if (!(await isOwnCopy(cwd, file))) files.push(file);
  let text = diff.text;
  let truncated = diff.cut || untracked.cut || files.length > UNTRACKED_MAX;
  if (diff.cut) text += '\n';
  for (const file of files.slice(0, UNTRACKED_MAX)) {
    const one = await untrackedDiff(cwd, file);
    text += one.text;
    truncated ||= one.cut;
  }
  return { text: text.slice(0, DIFF_MAX), files, truncated: truncated || text.length > DIFF_MAX };
}
