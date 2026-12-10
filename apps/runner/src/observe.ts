import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { parseSkill } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
import { validateProject, within } from './workspace.js';
export const skillRoots = [
  path.join(os.homedir(), '.agents/skills'),
  path.join(os.homedir(), '.claude/skills'),
  path.join(os.homedir(), '.codex/skills'),
];
export async function discoverSkills() {
  const found: { path: string; slug: string; description: string }[] = [];
  async function walk(dir: string, depth: number) {
    if (depth > 6 || found.length >= 2000) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const file = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(file, depth + 1);
      else if (ent.name === 'SKILL.md') {
        try {
          const stat = await fs.stat(file);
          if (stat.size > 200000) continue;
          const meta = parseSkill(await fs.readFile(file, 'utf8'));
          found.push({ path: file, ...meta });
        } catch {
          /* Best-effort discovery or cleanup: unavailable sources are skipped. */
        }
      }
    }
  }
  for (const root of skillRoots) await walk(root, 0);
  return found;
}
export async function readDiscoveredSkill(file: string) {
  const real = await fs.realpath(file);
  if (!skillRoots.some((root) => within(root, real)))
    throw new Error('Skill is outside supported roots');
  if (path.basename(real) !== 'SKILL.md' || (await fs.stat(real)).size > 200000)
    throw new Error('Invalid skill file');
  const content = await fs.readFile(real, 'utf8');
  parseSkill(content);
  return content;
}
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
export async function installHooks(cwd: string) {
  const root = await validateProject(cwd);
  const dir = path.join(root, '.claude');
  await fs.mkdir(dir, { recursive: true });
  if (!within(root, await fs.realpath(dir)))
    throw new Error('Claude settings directory escapes project');
  const file = path.join(dir, 'settings.local.json');
  let config: any = {};
  try {
    if ((await fs.lstat(file)).isSymbolicLink())
      throw new Error('Refusing symlinked Claude settings');
    config = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
  }
  const command = `${quote(process.execPath)} ${quote(path.join(import.meta.dirname, 'hook.mjs'))} ${quote(path.join(runnerConfig.state, 'hooks'))}`;
  config.hooks ||= {};
  for (const event of [
    'SessionStart',
    'UserPromptSubmit',
    'Stop',
    'SessionEnd',
    'SubagentStart',
    'SubagentStop',
    'Notification',
  ]) {
    config.hooks[event] ||= [];
    if (
      !config.hooks[event].some((rule: any) => rule.hooks?.some((h: any) => h.command === command))
    )
      config.hooks[event].push({
        ...(event === 'Notification' ? { matcher: 'permission_prompt' } : {}),
        hooks: [{ type: 'command', command, timeout: 5 }],
      });
  }
  const previous = await fs.readFile(file).catch(() => null);
  if (previous)
    await fs.writeFile(`${file}.crewfloor-backup-${Date.now()}`, previous, { flag: 'wx' });
  const tmp = file + '.crewfloor.tmp';
  await fs.writeFile(tmp, JSON.stringify(config, null, 2) + '\n');
  await fs.rename(tmp, file);
}
