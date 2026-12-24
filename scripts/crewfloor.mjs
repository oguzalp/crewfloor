/**
 * The `crewfloor` command (#165): installs, runs and updates Crewfloor on this computer. It wraps
 * scripts/local.mjs and uses Node's own modules only, because it runs before any package exists.
 */
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { currentVersion } from './cli/install.mjs';
import * as lifecycle from './cli/lifecycle.mjs';
import { open, refuseActiveRuns, script, start, stop } from './cli/service.mjs';
import { CliError, preflight } from './cli/system.mjs';
import { releaseTag } from './cli/versions.mjs';

const root = path.resolve(import.meta.dirname, '..');
const HELP = `Crewfloor: an office for your AI coding agents.

Usage: crewfloor <command>

  start              Start Crewfloor
  stop               Stop it; your data is kept (--force: also while runs are in progress)
  restart            Stop and start, for example after a settings change (--force)
  status             Show what is running
  open               Open the app in your browser
  logs [name]        Follow the logs: runner, api, worker or web (default: all)
  update             Back up, then move to the newest release (--version 1.2.0)
  backup             Back up the database
  restore [file]     List backups, or restore one (--confirm)
  doctor             Check Docker, the services, the runner and your agents
  reset-password     Set a new password: crewfloor reset-password <username>
  config             Show where the settings are
  uninstall          Remove Crewfloor, keep your data (--delete-data: remove both)
  version            Show the installed version
  help               Show this help`;

const SERVICES = ['api', 'worker', 'web'];
function logs(name) {
  if (name && name !== 'runner' && !SERVICES.includes(name))
    throw new CliError(`Unknown log "${name}". Use runner, api, worker or web.`);
  const follow = (bin, args) =>
    spawn(bin, args, { cwd: root, stdio: 'inherit' }).on('error', (e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
  if (!name || name === 'runner') follow('tail', ['-n', '100', '-F', '.local/runner.log']);
  if (name !== 'runner')
    follow('docker', ['compose', 'logs', '-f', '--tail', '100', ...(name ? [name] : SERVICES)]);
}

const flag = { type: 'boolean', default: false };
const COMMANDS = {
  start: { run: () => start(root) },
  stop: {
    options: { force: flag },
    run: async ({ force }) => {
      await refuseActiveRuns(root, { force, command: 'stop' });
      await stop(root);
    },
  },
  restart: {
    options: { force: flag },
    run: async ({ force }) => {
      await refuseActiveRuns(root, { force, command: 'restart' });
      await preflight(root);
      await stop(root);
      await start(root);
    },
  },
  status: { run: () => lifecycle.status(root) },
  open: { run: () => open(root) },
  logs: { args: 1, run: (_, [name]) => logs(name) },
  update: {
    options: { version: { type: 'string' }, 'no-start': flag },
    run: (o) => lifecycle.update(root, { version: o.version, noStart: o['no-start'] }),
  },
  backup: { run: () => lifecycle.backup(root) },
  restore: {
    args: 1,
    options: { confirm: flag },
    run: ({ confirm }, [file]) => lifecycle.restore(root, { file, confirm }),
  },
  doctor: {
    options: { agents: flag, json: flag, strict: flag },
    run: (o) => {
      const flags = Object.keys(o).flatMap((k) => (o[k] ? [`--${k}`] : []));
      if (!script(root, 'doctor', ...flags)) process.exitCode = 1; // It named the problem itself.
    },
  },
  'reset-password': { args: 1, run: (_, [name]) => lifecycle.resetPassword(root, name) },
  config: { run: () => lifecycle.config(root) },
  uninstall: {
    options: { yes: flag, 'delete-data': flag },
    run: (o) => lifecycle.uninstall(root, { yes: o.yes, deleteData: o['delete-data'] }),
  },
  version: { run: async () => console.log(await currentVersion(root)) },
  help: { run: () => console.log(HELP) },
  // Not in the help: the second half of install.sh and of `update`.
  'finish-install': {
    options: { version: { type: 'string' }, 'no-start': flag },
    run: (o) =>
      lifecycle.finishInstall(root, {
        version: releaseTag(o.version),
        noStart: o['no-start'],
        binDir: process.env.CREWFLOOR_BIN_DIR || path.join(os.homedir(), '.local/bin'),
      }),
  },
};

async function main([name = 'help', ...rest]) {
  const alias = { '--help': 'help', '-h': 'help', '--version': 'version', '-v': 'version' }[name];
  const command = Object.hasOwn(COMMANDS, alias ?? name) ? COMMANDS[alias ?? name] : null;
  if (!command) throw new CliError(`Unknown command "${name}". See: crewfloor help`);
  if (rest.includes('--help') || rest.includes('-h')) return console.log(HELP);
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: command.options ?? {}, allowPositionals: true });
  } catch (e) {
    throw new CliError(`${e.message}\nSee: crewfloor help`);
  }
  if (parsed.positionals.length > (command.args ?? 0))
    throw new CliError(`Unexpected "${parsed.positionals.at(-1)}". See: crewfloor help`);
  await command.run(parsed.values, parsed.positionals);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof CliError ? e.message : e);
  process.exitCode = 1;
});
