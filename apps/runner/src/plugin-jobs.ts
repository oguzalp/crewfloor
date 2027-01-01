import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  PLUGIN_SEARCH_LIMIT,
  pluginAnswerSchema,
  pluginCommandSchema,
  pluginIdSchema,
  redact,
  type PluginAnswer,
  type PluginCommand,
  type PluginMatch,
  type PluginPreview,
  type PluginReport,
  type PluginResult,
  type PluginSeen,
} from '@crewfloor/shared';
import { availablePlugins, pluginCli, pluginCliOk, type AvailablePlugins } from './plugin-cli.js';
import { previewFolder } from './plugin-preview.js';
import { pluginReport, pluginsRoot, readJson, record } from './plugins.js';

/** Claude Code keeps its plugin list in one file, so its steps run one after another. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => undefined);
  return next;
}

const listCacheMs = 60_000;
let listed: { at: number; plugins: AvailablePlugins } | undefined;
async function pluginLists() {
  if (!listed || Date.now() - listed.at > listCacheMs)
    listed = { at: Date.now(), plugins: await availablePlugins() };
  return listed.plugins;
}

const split = (pluginId: string) => {
  const at = pluginId.lastIndexOf('@');
  return { name: pluginId.slice(0, at), marketplace: pluginId.slice(at + 1) };
};

/** Lower is better; undefined when a word of the query is nowhere in the plugin. */
function rank(name: string, description: string, query: string) {
  const own = name.toLowerCase();
  if (!query || own === query) return 0;
  if (own.startsWith(query)) return 1;
  if (own.includes(query)) return 2;
  const text = `${own} ${description.toLowerCase()}`;
  return query.split(/\s+/).every((word) => text.includes(word)) ? 3 : undefined;
}

export function searchPlugins({ installed, available }: AvailablePlugins, text: string) {
  const query = text.toLowerCase();
  const all = [
    ...installed.map(({ id }) => ({ id, ...split(id), description: '', uses: 0, installed: true })),
    ...available.map((p) => ({
      id: p.pluginId,
      name: p.name,
      marketplace: p.marketplaceName,
      description: (p.description ?? '').slice(0, 1000),
      uses: p.installCount ?? 0,
      installed: false,
    })),
  ];
  const found = all
    .flatMap((plugin) => {
      const score = rank(plugin.name, plugin.description, query);
      // A name this app cannot store could not be used after its install either.
      const usable = pluginIdSchema.safeParse(plugin.id).success;
      return score === undefined || !usable ? [] : [{ plugin, score }];
    })
    .sort((a, b) => a.score - b.score || b.plugin.uses - a.plugin.uses);
  return {
    plugins: found
      .slice(0, PLUGIN_SEARCH_LIMIT)
      .map(({ plugin: { uses: _, ...match } }): PluginMatch => match),
    total: found.length,
    lists: [...new Set(all.map((p) => p.marketplace))].sort().slice(0, 200),
  };
}

/** A Claude Code config that knows this machine's lists and has no plugins installed. */
async function emptyConfig() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-plugin-'));
  const root = pluginsRoot();
  await fs.mkdir(path.join(dir, 'plugins'));
  for (const file of [
    'known_marketplaces.json',
    'plugin-directory-cache-v2.json',
    'plugin-catalog-cache.json',
  ])
    await fs
      .copyFile(path.join(root, file), path.join(dir, 'plugins', file))
      .catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
  const settings = record(await readJson(path.join(path.dirname(root), 'settings.json')));
  await fs.writeFile(
    path.join(dir, 'settings.json'),
    JSON.stringify({ extraKnownMarketplaces: settings.extraKnownMarketplaces ?? {} }),
  );
  return dir;
}

/**
 * Looks at a plugin without installing it for anyone: Claude Code installs it into an empty config,
 * which runs nothing of it, and the files are read there. A plugin that is made by a command is not
 * fetched; that command is shown instead.
 */
async function inspect(pluginId: string): Promise<PluginPreview> {
  // A list that cannot be refreshed now still has its last copy on this machine.
  await pluginCli(['marketplace', 'update', split(pluginId).marketplace]);
  const config = await emptyConfig();
  try {
    const result = await pluginCli(['install', pluginId], config);
    if (result.shownCommand) {
      const { command, sha256 } = result.shownCommand;
      const match = (await pluginLists()).available.find((p) => p.pluginId === pluginId);
      return {
        id: pluginId,
        version: null,
        description: (match?.description ?? '').slice(0, 2000),
        author: null,
        contents: null,
        runs: [redact(command).slice(0, 500)],
        seen: { commandSha256: sha256 },
      };
    }
    if (result.outcome !== 'ok')
      throw new Error(result.message || 'Claude Code could not fetch this plugin');
    const report = await pluginReport(path.join(config, 'plugins'));
    const plugin = report.plugins?.find((p) => `${p.name}@${p.marketplace}` === pluginId);
    if (!plugin) throw new Error(report.errors[0] ?? 'The plugin was not found after its download');
    return { id: pluginId, version: plugin.version, ...(await previewFolder(plugin.path)) };
  } finally {
    await fs.rm(config, { recursive: true, force: true });
  }
}

/** The flag that accepts exactly the command the person saw; none for a plugin made of files. */
async function acceptFlag(pluginId: string, seen: PluginSeen) {
  const now = (await inspect(pluginId)).seen;
  if (JSON.stringify(now) !== JSON.stringify(seen))
    throw new Error('This plugin changed since you looked at it. Open it again and check it.');
  return 'commandSha256' in seen ? ['--accept-command', seen.commandSha256] : [];
}

async function change(job: Extract<PluginCommand, { pluginId: string }>): Promise<PluginResult> {
  if (job.op === 'inspect') return { op: job.op, preview: await inspect(job.pluginId) };
  const flags = job.op === 'uninstall' ? [] : await acceptFlag(job.pluginId, job.seen);
  await pluginCliOk([job.op, job.pluginId, ...flags]);
  listed = undefined;
  const report = await pluginReport();
  if (!report.plugins) throw new Error(report.errors[0] ?? 'The installed plugins are unreadable');
  const there = report.plugins.some((p) => `${p.name}@${p.marketplace}` === job.pluginId);
  if (there === (job.op === 'uninstall'))
    throw new Error(
      there
        ? 'Claude Code still lists this plugin after removing it'
        : 'Claude Code does not list this plugin after installing it',
    );
  return { op: job.op, pluginId: job.pluginId, report };
}

async function work(job: PluginCommand): Promise<PluginResult> {
  if (job.op === 'search') return { op: job.op, ...searchPlugins(await pluginLists(), job.query) };
  if (job.op !== 'add-list') return change(job);
  const { marketplace } = await pluginCliOk(['marketplace', 'add', job.source]);
  listed = undefined;
  return { op: job.op, name: marketplace ?? job.source };
}

/** Always resolves: a failure is the reason in words, without secrets. */
export async function runPluginJob(raw: unknown): Promise<PluginAnswer> {
  try {
    const job = pluginCommandSchema.parse(raw);
    return pluginAnswerSchema.parse({ result: await inTurn(() => work(job)) });
  } catch (e) {
    const message =
      e instanceof z.ZodError
        ? e.issues.map((x) => x.message).join('; ')
        : e instanceof Error
          ? e.message
          : String(e);
    return { error: redact(message).slice(0, 2000) || 'The plugin step failed' };
  }
}

/** The installed plugins with the newest version of each; nothing is updated. */
export async function pluginUpdates(): Promise<PluginReport> {
  const report = await pluginReport();
  const latest: Record<string, string> = {};
  const errors: string[] = [];
  for (const { name, marketplace } of report.plugins ?? []) {
    const id = `${name}@${marketplace}`;
    try {
      const { version } = await inTurn(() => inspect(id));
      if (version) latest[id] = version;
    } catch (e) {
      errors.push(redact(`No update check for ${id}: ${(e as Error).message}`).slice(0, 1000));
    }
  }
  // Read again: a plugin can be installed or removed while the others are checked.
  const now = await pluginReport();
  return { ...now, errors: [...now.errors, ...errors].slice(0, 50), latest };
}
