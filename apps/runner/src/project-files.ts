import fs from 'node:fs/promises';
import path from 'node:path';
import {
  remoteRepo,
  redact,
  type CodeHostKind,
  type ProjectFilesReport,
  type ProjectRemote,
} from '@crewfloor/shared';
import { hasHostToken } from './code-host/token.js';
import { runnerConfig } from './config.js';
import { originUrl, validateProject, within } from './workspace.js';

/** A file's text when it exists inside the project folder after symlinks; else null. */
async function readInside(root: string, file: string) {
  let real: string;
  try {
    real = await fs.realpath(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (!within(root, real) || !(await fs.stat(real)).isFile()) return null;
  return fs.readFile(real, 'utf8');
}

const size = (text: string) => ({
  lines: text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0,
  characters: text.length,
});

// Claude Code ignores `@path` inside code spans and fenced blocks; `~` paths are outside the project.
function imports(text: string) {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const refs = [...prose.matchAll(/(?:^|\s)@([^\s~][^\s]*)/g)].map((m) => m[1]);
  return [...new Set(refs)];
}

/**
 * Lines and characters of `<project>/CLAUDE.md` plus its `@` imports, one level deep (#145d).
 * Imports outside the project folder are not read; null when there is no CLAUDE.md.
 */
export async function measureClaudeMd(projectPath: string, roots = runnerConfig.roots) {
  const root = await validateProject(projectPath, roots);
  const main = await readInside(root, path.join(root, 'CLAUDE.md'));
  if (main === null) return null;
  const total = size(main);
  for (const ref of imports(main)) {
    const text = await readInside(root, path.resolve(root, ref));
    if (text === null) continue;
    total.lines += size(text).lines;
    total.characters += text.length;
  }
  return total;
}

/** #25: names of the skill folders with a SKILL.md that the project itself ships. */
export async function listProjectSkills(projectPath: string, roots = runnerConfig.roots) {
  const root = await validateProject(projectPath, roots);
  const slugs = new Set<string>();
  for (const base of ['.claude/skills', '.agents/skills']) {
    let entries: string[];
    try {
      entries = await fs.readdir(path.join(root, base));
    } catch {
      continue;
    }
    for (const name of entries.sort())
      if ((await readInside(root, path.join(root, base, name, 'SKILL.md'))) !== null)
        slugs.add(name.slice(0, 100));
  }
  return [...slugs].slice(0, 200);
}

/** The server name of a remote, without the sign-in an https remote can carry. */
const serverOf = (url: string) =>
  (/^[a-z][a-z+]*:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url) ?? /^(?:[^/@:]+@)?([^/:]+):/.exec(url))?.[1]
    ?.toLowerCase()
    .slice(0, 255) ?? null;

/** #276: where `origin` is and whether this machine has a token for it; never the address itself. */
export async function projectRemote(
  projectPath: string,
  roots = runnerConfig.roots,
  hasToken: (host: CodeHostKind) => Promise<boolean> = hasHostToken,
): Promise<Omit<ProjectRemote, 'projectId'>> {
  const url = await originUrl(await validateProject(projectPath, roots));
  const repo = url ? remoteRepo(url) : null;
  return {
    server: url ? (serverOf(url) ?? 'a local folder') : null,
    host: repo?.host ?? null,
    path: repo?.path.slice(0, 500) ?? null,
    hostToken: repo ? await hasToken(repo.host) : false,
  };
}

/** Every project measured; a broken one becomes a redacted error so the rest are still reported. */
export async function projectFilesReport(
  projects: { id: string; path: string }[],
  roots = runnerConfig.roots,
  hasToken = hasHostToken,
): Promise<ProjectFilesReport> {
  const report: ProjectFilesReport = { projects: [], errors: [], skills: [], remotes: [] };
  const tokens = new Map<CodeHostKind, Promise<boolean>>();
  const once = (host: CodeHostKind) => {
    if (!tokens.has(host)) tokens.set(host, hasToken(host));
    return tokens.get(host)!;
  };
  for (const p of projects) {
    try {
      const measured = await measureClaudeMd(p.path, roots);
      if (measured) report.projects.push({ projectId: p.id, ...measured });
      const slugs = await listProjectSkills(p.path, roots);
      if (slugs.length) report.skills.push({ projectId: p.id, slugs });
      report.remotes.push({ projectId: p.id, ...(await projectRemote(p.path, roots, once)) });
    } catch (e) {
      if (report.errors.length < 50)
        report.errors.push(redact(e instanceof Error ? e.message : String(e)).slice(0, 1000));
    }
  }
  return report;
}
