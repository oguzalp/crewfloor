#!/usr/bin/env node
// A stand-in for `claude plugin …` (#4): installs from the catalog in CLAUDE_CATALOG the way Claude
// Code 2.1.358 does (registry, cache folders, result line), and writes each call to CLAUDE_CALLS.
import fs from 'node:fs';
import path from 'node:path';

const [, , , ...args] = process.argv;
const config = process.env.CLAUDE_CONFIG_DIR;
const catalog = JSON.parse(fs.readFileSync(process.env.CLAUDE_CATALOG, 'utf8'));
const registryFile = path.join(config, 'plugins', 'installed_plugins.json');
const registry = fs.existsSync(registryFile)
  ? JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  : { version: 2, plugins: {} };
const real = config === process.env.CLAUDE_REAL_CONFIG;
fs.appendFileSync(
  process.env.CLAUDE_CALLS,
  JSON.stringify({ args, real, inSession: 'CLAUDECODE' in process.env }) + '\n',
);

const finish = (result) => {
  console.log(JSON.stringify(result));
  process.exit(result.outcome === 'ok' ? 0 : 1);
};
const save = () => {
  fs.mkdirSync(path.dirname(registryFile), { recursive: true });
  fs.writeFileSync(registryFile, JSON.stringify(registry));
};

const [op, target] = args;
if (op === 'list') {
  const installed = Object.keys(registry.plugins);
  const available = Object.entries(catalog)
    .filter(([id]) => !installed.includes(id))
    .map(([id, p]) => ({
      pluginId: id,
      name: id.split('@')[0],
      description: p.description,
      marketplaceName: id.split('@')[1],
      installCount: p.uses,
      source: './x',
    }));
  console.log(JSON.stringify({ installed: installed.map((id) => ({ id })), available }));
} else if (op === 'marketplace') {
  if (target === 'add' && args[2] === 'ann/broken')
    finish({
      outcome: 'failed',
      message: 'Repository not found, token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    });
  finish({ outcome: 'ok', marketplace: target === 'add' ? 'team' : args[2] });
} else if (op === 'uninstall') {
  delete registry.plugins[target];
  save();
  finish({ outcome: 'ok' });
} else {
  const plugin = catalog[target];
  if (!plugin) finish({ outcome: 'failed', message: `Plugin "${target}" not found` });
  const accepted = args[args.indexOf('--accept-command') + 1];
  if (plugin.command && accepted !== plugin.sha256) {
    console.log('This plugin is installed by running a command:');
    finish({
      outcome: 'failed',
      failureCode: 'command_source_refused',
      shownCommand: { command: plugin.command, sha256: plugin.sha256 },
    });
  }
  const [name, list] = target.split('@');
  const installPath = path.join(config, 'plugins', 'cache', list, name, plugin.version);
  fs.cpSync(plugin.folder, installPath, { recursive: true });
  // Claude Code marks a plugin in use; that must not look like a change.
  fs.writeFileSync(path.join(installPath, '.in_use'), String(Math.random()));
  registry.plugins[target] = [{ scope: 'user', installPath, version: plugin.version }];
  save();
  finish({ outcome: 'ok' });
}
