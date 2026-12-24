import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

/** A problem the user can act on: printed without a stack trace. */
export class CliError extends Error {}

/** Runs a command, streaming its output; throws when it fails. */
export function run(bin, args, options = {}) {
  const r = spawnSync(bin, args, { stdio: 'inherit', ...options });
  if (r.error?.code === 'ENOENT') throw new CliError(`${bin} is not installed or not on the PATH.`);
  if (r.status !== 0)
    throw new CliError(`${bin} ${args[0]} failed (exit ${r.status ?? r.signal}).`);
}

/** Runs a command quietly and returns its trimmed output, or null when it fails. */
export function read(bin, args, options = {}) {
  const r = spawnSync(bin, args, { encoding: 'utf8', ...options });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function portBusy(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (busy) => {
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

const realpath = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir; // Deleted since: its containers still hold the project name.
  }
};

/** Another folder's containers of the `crewfloor` Docker project, from `docker compose ls`. */
export function foreignProject(list, root) {
  const project = list.find((p) => p.Name === 'crewfloor');
  if (!project) return null;
  const folder = path.dirname(String(project.ConfigFiles).split(',')[0]);
  return realpath(folder) === realpath(root) ? null : folder;
}

const PORTS = [
  [4311, 'the web page'],
  [4310, 'the API'],
  [54329, 'the database'],
];

/** Docker works and no other checkout holds the project. `ports` also checks what `start` needs. */
export async function preflight(root, { ports = false, read: ask = read, busy = portBusy } = {}) {
  if (ask('docker', ['--version']) === null)
    throw new CliError(
      'Docker is not installed. Get it from https://docs.docker.com/get-docker/ and try again.',
    );
  if (ask('docker', ['compose', 'version']) === null)
    throw new CliError(
      'Docker Compose is missing. See https://docs.docker.com/compose/install/ and try again.',
    );
  if (ask('docker', ['info']) === null)
    throw new CliError(
      'Docker is not running, or you may not use it. Start Docker Desktop (on Linux: the docker service, with your user in the docker group) and try again.',
    );
  const list = JSON.parse(ask('docker', ['compose', 'ls', '-a', '--format', 'json']) || '[]');
  const other = foreignProject(list, root);
  if (other)
    throw new CliError(
      [
        `Another copy of Crewfloor already uses Docker, from ${other}.`,
        'Stop it there first: pnpm stop:local && docker compose down (your data is kept).',
        `To keep using its accounts and keys, copy ${other}/.env to ${root}/.env before you start.`,
      ].join('\n'),
    );
  if (!ports || list.some((p) => p.Name === 'crewfloor' && /running/.test(p.Status))) return;
  for (const [port, what] of PORTS)
    if (await busy(port))
      throw new CliError(
        `Port ${port} is in use by another program, and Crewfloor needs it for ${what}. Close that program and try again.`,
      );
}

/** Opens the browser when there is one; the address is always printed too. */
export function openBrowser(url) {
  if (process.env.CREWFLOOR_NO_OPEN) return;
  const [bin, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.env.WSL_DISTRO_NAME
        ? ['explorer.exe', [url]]
        : ['xdg-open', [url]];
  if (process.platform === 'linux' && !process.env.WSL_DISTRO_NAME && !hasDisplay()) return;
  const child = spawn(bin, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // No opener installed: the printed address is enough.
  child.unref();
}
const hasDisplay = () => !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
