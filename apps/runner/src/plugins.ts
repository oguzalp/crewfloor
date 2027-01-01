import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  hostPluginSchema,
  redact,
  skillFrontMatter,
  type HostPlugin,
  type PluginContents,
  type PluginReport,
  type RunPlugin,
} from '@crewfloor/shared';
import { within } from './workspace.js';

/**
 * Claude Code plugins installed on this host (#144). Layout checked against Claude Code 2.1.333:
 * `plugins/installed_plugins.json` (version 2) maps `name@marketplace` to installs with a scope
 * and an `installPath` under `plugins/cache`. Manifest fields:
 * https://code.claude.com/docs/en/plugins-reference. Only skill front matter leaves the host.
 */
export const pluginsRoot = () =>
  path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins');

const registrySchema = z.object({
  plugins: z.record(
    z.string(),
    z.array(
      z.object({ scope: z.string(), installPath: z.string(), version: z.string().optional() }),
    ),
  ),
});

export async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    // The parser message quotes file content; name the file only.
    throw new Error(`${path.basename(file)} is not valid JSON`);
  }
}

export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const strings = (v: unknown) =>
  (typeof v === 'string' ? [v] : Array.isArray(v) ? v : []).filter(
    (x): x is string => typeof x === 'string',
  );
// Manifest paths are relative to the plugin root and must stay inside it.
export const inside = (dir: string, rel: string) => {
  const full = path.resolve(dir, rel);
  return within(dir, full) ? full : undefined;
};
const entries = (dir: string) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

async function readSkill(dir: string) {
  const content = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8').catch(() => undefined);
  if (content === undefined) return undefined;
  const meta = skillFrontMatter(content);
  return {
    name: (meta.name ?? path.basename(dir)).slice(0, 200),
    description: (meta.description ?? '').slice(0, 2000),
  };
}

/** A skill root is a skill folder itself or a folder of skill folders. */
async function skillsIn(roots: string[]) {
  const skills: PluginContents['skills'] = [];
  for (const root of roots) {
    const direct = await readSkill(root);
    if (direct) skills.push(direct);
    else
      for (const child of await entries(root))
        if (child.isDirectory()) {
          const skill = await readSkill(path.join(root, child.name));
          if (skill) skills.push(skill);
        }
  }
  return skills;
}

/** Markdown component names (subagents, commands) from `.md` files or folders of them. */
async function markdownNames(paths: string[]) {
  const names: string[] = [];
  for (const p of paths) {
    if (p.endsWith('.md')) names.push(path.basename(p, '.md'));
    else
      for (const child of await entries(p))
        if (child.isFile() && child.name.endsWith('.md')) names.push(child.name.slice(0, -3));
  }
  return names;
}

/** A manifest config that is inline or in files, the default file first. */
export async function pluginConfigs(dir: string, value: unknown, defaultFile: string) {
  const configs = [await readJson(path.join(dir, defaultFile))];
  if (typeof value === 'string' || Array.isArray(value)) {
    for (const p of strings(value)) {
      const file = inside(dir, p);
      // A remote MCP bundle URL is one server of unknown name; the plugin is heavy either way.
      configs.push(file ? await readJson(file) : { [p]: {} });
    }
  } else configs.push(value);
  return configs;
}

/** Keys of such a config; `wrapper` unwraps `{ hooks: … }`-style files. */
async function configKeys(dir: string, value: unknown, defaultFile: string, wrapper: string) {
  return (await pluginConfigs(dir, value, defaultFile)).flatMap((c) => {
    const config = record(c);
    return Object.keys(wrapper in config ? record(config[wrapper]) : config);
  });
}

/** What a plugin folder carries, following the manifest's replace/add/merge rules. */
export async function pluginContents(dir: string): Promise<PluginContents> {
  const manifest = record(await readJson(path.join(dir, '.claude-plugin', 'plugin.json')));
  const paths = (value: unknown, fallback: string[]) =>
    (value === undefined ? fallback : strings(value))
      .map((p) => inside(dir, p))
      .filter((p): p is string => !!p);
  const commandMap = record(manifest.commands);
  const unique = (xs: string[]) => [...new Set(xs)].slice(0, 200);
  // `skills` adds to `skills/`; `agents` and `commands` replace their default folders.
  const skillRoots = new Set([path.join(dir, 'skills'), ...paths(manifest.skills, [])]);
  return {
    skills: (await skillsIn([...skillRoots])).slice(0, 200),
    agents: unique(await markdownNames(paths(manifest.agents, ['./agents']))),
    commands: unique(
      Object.keys(commandMap).length
        ? Object.keys(commandMap)
        : await markdownNames(paths(manifest.commands, ['./commands'])),
    ),
    hooks: unique(await configKeys(dir, manifest.hooks, 'hooks/hooks.json', 'hooks')),
    mcpServers: unique(await configKeys(dir, manifest.mcpServers, '.mcp.json', 'mcpServers')),
  };
}

/** User-scope installs; project-scope ones belong to their project's own settings. */
async function discoverPlugins(root: string) {
  const raw = await readJson(path.join(root, 'installed_plugins.json'));
  if (raw === undefined) return { plugins: [], errors: [] };
  const registry = registrySchema.safeParse(raw);
  if (!registry.success) throw new Error('installed_plugins.json has an unknown format');
  const plugins: HostPlugin[] = [];
  const errors: string[] = [];
  for (const [key, installs] of Object.entries(registry.data.plugins)) {
    const install = installs.find((x) => x.scope === 'user');
    if (!install) continue;
    const at = key.lastIndexOf('@');
    try {
      if (!within(root, path.resolve(install.installPath)))
        throw new Error('installed outside the plugins folder');
      plugins.push(
        hostPluginSchema.parse({
          name: key.slice(0, at),
          marketplace: key.slice(at + 1),
          version: install.version?.slice(0, 100) ?? null,
          path: path.resolve(install.installPath),
          contents: await pluginContents(path.resolve(install.installPath)),
        }),
      );
    } catch (e) {
      const reason =
        e instanceof z.ZodError ? e.issues.map((x) => x.message).join('; ') : (e as Error).message;
      errors.push(redact(`Skipped ${key}: ${reason}`).slice(0, 1000));
    }
  }
  return { plugins: plugins.slice(0, 500), errors: errors.slice(0, 50) };
}

/** The report for the API; a registry that cannot be read keeps the stored list unchanged. */
export async function pluginReport(root = pluginsRoot()): Promise<PluginReport> {
  try {
    return await discoverPlugins(root);
  } catch (e) {
    return {
      plugins: null,
      errors: [redact(`Plugins could not be read: ${(e as Error).message}`)],
    };
  }
}

/** Plugins whose folder still exists under the plugins root; the rest are named as missing. */
export async function installedPlugins(plugins: RunPlugin[] = [], root = pluginsRoot()) {
  const realRoot = await fs.realpath(root).catch(() => root);
  const usable: RunPlugin[] = [];
  const missing: string[] = [];
  for (const plugin of plugins) {
    const real = await fs.realpath(plugin.path).catch(() => undefined);
    const ok = !!real && within(realRoot, real) && (await fs.stat(real)).isDirectory();
    if (ok) usable.push({ name: plugin.name, path: real });
    else missing.push(plugin.name);
  }
  return { usable, missing };
}
