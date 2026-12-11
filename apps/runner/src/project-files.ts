import fs from 'node:fs/promises';
import path from 'node:path';
import { redact, type ProjectFilesReport } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
import { validateProject, within } from './workspace.js';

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

/** Every project measured; a broken one becomes a redacted error so the rest are still reported. */
export async function projectFilesReport(
  projects: { id: string; path: string }[],
  roots = runnerConfig.roots,
): Promise<ProjectFilesReport> {
  const report: ProjectFilesReport = { projects: [], errors: [], skills: [] };
  for (const p of projects) {
    try {
      const measured = await measureClaudeMd(p.path, roots);
      if (measured) report.projects.push({ projectId: p.id, ...measured });
      const slugs = await listProjectSkills(p.path, roots);
      if (slugs.length) report.skills.push({ projectId: p.id, slugs });
    } catch (e) {
      if (report.errors.length < 50)
        report.errors.push(redact(e instanceof Error ? e.message : String(e)).slice(0, 1000));
    }
  }
  return report;
}
