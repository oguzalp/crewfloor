import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { redact } from '@crewfloor/shared';
import { pluginConfigs, pluginContents, readJson, record, strings } from './plugins.js';

/** Files Claude Code itself writes into an installed plugin; they differ between two installs. */
const volatile = /^\.(git|in_use|orphaned_at|claude-directory-proof\.json)$/;

async function filesOf(dir: string, rel = ''): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    if (!rel && volatile.test(entry.name)) continue;
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...(await filesOf(dir, child)));
    else files.push(child);
  }
  return files;
}

/** One value for everything in a plugin's folder, so a changed plugin is noticed. */
export async function pluginDigest(dir: string) {
  const hash = createHash('sha256');
  for (const file of (await filesOf(dir)).sort()) {
    const full = path.join(dir, file);
    const stat = await fs.lstat(full);
    const content = stat.isSymbolicLink() ? await fs.readlink(full) : await fs.readFile(full);
    const body = createHash('sha256').update(content).digest('hex');
    hash.update(`${JSON.stringify(file)} ${stat.isSymbolicLink() ? 'link' : 'file'} ${body}\n`);
  }
  return hash.digest('hex');
}

/** Every command line and address in a config, however deep: hooks nest theirs in lists. */
function commandsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(commandsIn);
  const config = record(value);
  const own =
    typeof config.command === 'string'
      ? [[config.command, ...strings(config.args)].join(' ')]
      : typeof config.url === 'string'
        ? [config.url]
        : [];
  return [...own, ...Object.values(config).flatMap(commandsIn)];
}

/** What a plugin's hooks, servers and programs run; values of variables and headers stay here. */
async function pluginRuns(dir: string, manifest: Record<string, unknown>) {
  const sources: [string, string][] = [
    ['hooks', 'hooks/hooks.json'],
    ['mcpServers', '.mcp.json'],
    ['lspServers', '.lsp.json'],
    ['monitors', 'monitors/monitors.json'],
  ];
  const runs: string[] = [];
  for (const [key, file] of sources) {
    const configs = await pluginConfigs(dir, manifest[key], file);
    runs.push(...configs.flatMap(commandsIn));
    // A server bundle is named by its address or file, not by a command.
    if (key === 'mcpServers')
      runs.push(...strings(manifest[key]).filter((x) => !/\.json$/.test(x)));
  }
  const programs = await fs.readdir(path.join(dir, 'bin')).catch(() => []);
  runs.push(...programs.map((name) => `bin/${name}`));
  return [...new Set(runs)].map((x) => redact(x).slice(0, 500)).slice(0, 100);
}

const author = (value: unknown) => {
  const name = typeof value === 'string' ? value : record(value).name;
  return typeof name === 'string' && name ? name.slice(0, 200) : null;
};

/** What a person sees before they say yes to the plugin in `dir`. */
export async function previewFolder(dir: string) {
  const manifest = record(await readJson(path.join(dir, '.claude-plugin', 'plugin.json')));
  return {
    description: String(manifest.description ?? '').slice(0, 2000),
    author: author(manifest.author),
    contents: await pluginContents(dir),
    runs: await pluginRuns(dir, manifest),
    seen: { digest: await pluginDigest(dir) },
  };
}
