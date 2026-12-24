import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { CliError, read, run } from './system.mjs';

/** What an install keeps when the app folder goes away (`uninstall`), and gets back on a reinstall. */
const KEPT = ['.env', '.local', 'backups'];
const LAUNCHER_MARK = '# Installed by Crewfloor';

export const markerFile = (root) => path.join(root, '.local/install.json');
export const keptDir = (root) => path.join(path.dirname(root), 'kept');

/** The installed release, or null in a developer's clone. */
export async function installed(root) {
  const text = await fs.readFile(markerFile(root), 'utf8').catch(() => null);
  return text === null ? null : JSON.parse(text);
}

export async function requireInstalled(root) {
  const marker = await installed(root);
  if (!marker)
    throw new CliError(
      `${root} is a clone, not an installed copy. Use git and the pnpm commands there.`,
    );
  return marker;
}

export const readEnv = (root) =>
  fs.readFile(path.join(root, '.env'), 'utf8').then(parseEnv, () => ({}));

/** The runner's packages only; web, API and worker live in Docker. */
export async function installDependencies(root) {
  const { packageManager } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const nodeDir = path.dirname(process.execPath);
  const env = {
    ...process.env,
    CI: 'true',
    PATH: `${nodeDir}${path.delimiter}${process.env.PATH}`,
  };
  const install = ['install', '--frozen-lockfile', '--prod', '--filter', '@crewfloor/runner...'];
  run(
    'npx',
    ['-y', packageManager, ...install, '--reporter', 'append-only', '--loglevel', 'warn'],
    {
      cwd: root,
      env,
    },
  );
}

export const writeMarker = async (root, marker) => {
  await fs.mkdir(path.dirname(markerFile(root)), { recursive: true });
  await fs.writeFile(markerFile(root), `${JSON.stringify(marker, null, 2)}\n`);
};

const exists = (file) =>
  fs.lstat(file).then(
    () => true,
    () => false,
  );

/** Moves the data out of the app folder; an older copy that is still there is set aside. */
export async function keepData(root) {
  const kept = keptDir(root);
  await fs.mkdir(kept, { recursive: true });
  for (const name of KEPT) {
    const [from, to] = [path.join(root, name), path.join(kept, name)];
    if (!(await exists(from))) continue;
    if (await exists(to)) await fs.rename(to, `${to}.old-${Date.now()}`);
    await fs.rename(from, to);
  }
}

/** Gives a reinstall its data back; never replaces a file that is already in the app folder. */
export async function returnData(root) {
  const kept = keptDir(root);
  for (const name of KEPT) {
    const [from, to] = [path.join(kept, name), path.join(root, name)];
    if ((await exists(from)) && !(await exists(to))) await fs.rename(from, to);
  }
  await fs.rmdir(kept).catch(() => {}); // Absent, or it holds something older: leave it.
}

const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

/** The `crewfloor` command. It falls back to the PATH's Node when the recorded one was upgraded. */
export async function writeLauncher(root, binDir, node = process.execPath) {
  const file = path.join(binDir, 'crewfloor');
  const existing = await fs.readFile(file, 'utf8').catch(() => null);
  if (existing !== null && !existing.includes(LAUNCHER_MARK))
    throw new CliError(`${file} already exists and is not Crewfloor's. Move it and try again.`);
  await fs.mkdir(binDir, { recursive: true });
  const script = [
    '#!/bin/sh',
    LAUNCHER_MARK,
    `node=${quote(node)}`,
    '[ -x "$node" ] || node=node',
    `exec "$node" ${quote(path.join(root, 'scripts/crewfloor.mjs'))} "$@"`,
    '',
  ].join('\n');
  await fs.writeFile(`${file}.tmp`, script, { mode: 0o755 });
  await fs.rename(`${file}.tmp`, file);
  return file;
}

export async function removeLauncher(file) {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  if (text.includes(LAUNCHER_MARK)) await fs.rm(file);
}

/** New projects go into the first project folder, which must exist (#158). */
export async function ensureProjectsFolder(root) {
  const first = ((await readEnv(root)).PROJECT_ROOTS || '~/Projects').split(',')[0].trim();
  const dir = first.replace(/^~(?=$|\/)/, os.homedir());
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export const currentVersion = async (root) =>
  (await installed(root))?.version ??
  read('git', ['describe', '--tags', '--always', '--dirty'], { cwd: root }) ??
  'unknown';
