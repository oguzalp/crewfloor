import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { runnerPid } from '../runner-state.mjs';
import { removeImages } from './images.mjs';
import * as install from './install.mjs';
import { APP_URL, compose, healthy, local, refuseActiveRuns, start, stop } from './service.mjs';
import { CliError, preflight, read, run } from './system.mjs';
import { compareVersions, latestRelease, releaseTag } from './versions.mjs';

/** The last step of install.sh, also run by a repeated install: every part may already be done. */
export async function finishInstall(root, { version, binDir, noStart }) {
  await install.returnData(root);
  console.log('Installing the host runner…');
  await install.installDependencies(root);
  const launcher = await install.writeLauncher(root, binDir);
  const { images = null } = (await install.installed(root)) ?? {};
  await install.writeMarker(root, { version, launcher, images });
  console.log(`Installed Crewfloor ${version}. Command: ${launcher}`);
  if (!process.env.PATH.split(path.delimiter).includes(binDir))
    console.log(
      `\nTo use it as "crewfloor", add this line to your shell's startup file (~/.zshrc or ~/.bashrc) and open a new terminal:\n\n  export PATH="${binDir}:$PATH"\n`,
    );
  if (noStart) console.log('Start it with: crewfloor start');
  else await start(root);
}

const startServices = (root) => compose(root, 'up', '-d', '--wait', 'db');

export async function update(root, { version, noStart }) {
  const marker = await install.requireInstalled(root);
  const target = version ? releaseTag(version) : latestRelease(root);
  const order = compareVersions(target, marker.version);
  if (order === 0) return console.log(`Crewfloor ${marker.version} is up to date.`);
  if (order < 0)
    throw new CliError(
      `Crewfloor ${marker.version} is newer than ${target}. Going back is not supported, because the database has moved on.`,
    );
  await refuseActiveRuns(root, {});
  await preflight(root);
  console.log(`Updating Crewfloor ${marker.version} → ${target}`);
  const git = ['-c', 'advice.detachedHead=false'];
  const ref = `refs/tags/${target}`;
  run('git', [...git, 'fetch', '--quiet', '--depth', '1', 'origin', `+${ref}:${ref}`], {
    cwd: root,
  });
  startServices(root);
  local(root, 'backup');
  await stop(root);
  run('git', [...git, 'checkout', '--quiet', target], { cwd: root });
  // From here the new version's own code runs. The marker still names the old release until its
  // packages are in, so a failed update is finished by running it again.
  run(
    process.execPath,
    [
      path.join(root, 'scripts/crewfloor.mjs'),
      'finish-install',
      '--version',
      target,
      ...(noStart ? ['--no-start'] : []),
    ],
    { env: { ...process.env, CREWFLOOR_BIN_DIR: path.dirname(marker.launcher) } },
  );
}

export async function backup(root) {
  await preflight(root);
  startServices(root);
  local(root, 'backup');
}

export async function restore(root, { file, confirm }) {
  const dir = path.join(root, 'backups');
  if (!file) {
    const names = (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.sql'));
    if (!names.length) return console.log('No backups yet. Make one: crewfloor backup');
    console.log(names.sort().reverse().join('\n'));
    return console.log('\nRestore one: crewfloor restore <name> --confirm');
  }
  const candidates = [path.resolve(file), path.join(dir, file)];
  const found = [];
  for (const c of candidates) if (await fs.stat(c).catch(() => null)) found.push(c);
  if (!found.length) throw new CliError(`Backup not found: ${file}`);
  if (!confirm)
    throw new CliError(
      `This replaces all current Crewfloor data with ${path.basename(found[0])}. Run it again with --confirm.`,
    );
  await refuseActiveRuns(root, {});
  await preflight(root);
  await stop(root);
  startServices(root);
  local(root, 'restore', found[0], '--confirm');
  await start(root);
}

async function ask(question) {
  if (!process.stdin.isTTY) return '';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function uninstall(root, { yes, deleteData }) {
  const marker = await install.requireInstalled(root);
  await refuseActiveRuns(root, {});
  if (deleteData) {
    console.log(
      'This deletes every account, task, run, backup and saved key of this Crewfloor. It cannot be undone.',
    );
    if ((await ask('Type crewfloor to confirm: ')) !== 'crewfloor')
      throw new CliError('Nothing was removed.');
  } else if (!yes && !/^y(es)?$/i.test(await ask('Remove Crewfloor? Your data is kept. [y/N] ')))
    throw new CliError('Nothing was removed. (Without a terminal, add --yes.)');
  await preflight(root);
  await stop(root);
  compose(root, 'down', ...(deleteData ? ['--volumes'] : []));
  removeImages();
  const home = path.dirname(root);
  if (deleteData) {
    await fs.rm(path.join(os.homedir(), '.crewfloor/runner-key'), { force: true });
    await fs.rm(install.keptDir(root), { recursive: true, force: true });
  } else await install.keepData(root);
  await install.removeLauncher(marker.launcher);
  process.chdir(os.homedir());
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(path.join(home, 'node'), { recursive: true, force: true });
  console.log(
    deleteData
      ? 'Crewfloor and its data are removed.'
      : `Crewfloor is removed. Your settings and backups are in ${install.keptDir(root)}, and the database stays in Docker. Installing again brings everything back.`,
  );
  const worktrees = path.join(os.homedir(), '.crewfloor/worktrees');
  if ((await fs.readdir(worktrees).catch(() => [])).length)
    console.log(`Work that agents left in ${worktrees} was not touched.`);
}

/** Runs inside the API container: an install has none of the API's packages on the host. */
export async function resetPassword(root, username) {
  if (!username) throw new CliError('Name the account: crewfloor reset-password <username>');
  await preflight(root);
  if (!(await healthy())) throw new CliError('Crewfloor is not running. Start it: crewfloor start');
  const tty = process.stdin.isTTY ? [] : ['-T'];
  const command = ['pnpm', '--silent', '--filter', '@crewfloor/api', 'reset-password', username];
  const args = ['compose', 'exec', ...tty, 'api', ...command];
  const r = spawnSync('docker', args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exitCode = 1; // The script named the problem itself.
}

/** Names only for secrets: this output ends up in screenshots and bug reports. */
export async function config(root) {
  const env = await install.readEnv(root);
  const shown = ['PROJECT_ROOTS', 'CLAUDE_BIN', 'CODEX_BIN', 'OPENCODE_BIN'];
  console.log(`Settings file: ${path.join(root, '.env')}\n`);
  for (const [name, value] of Object.entries(env))
    console.log(`  ${name.padEnd(28)} ${shown.includes(name) ? value : value ? 'set' : 'empty'}`);
  console.log('\nEdit the file, then run: crewfloor restart');
}

export async function status(root) {
  const [up, pid] = [await healthy(), await runnerPid(root)];
  const running =
    read('docker', ['compose', 'ps', '--status', 'running', '--services'], { cwd: root }) ?? '';
  console.log(`Crewfloor ${await install.currentVersion(root)}`);
  console.log(`  App       ${up ? `running at ${APP_URL}` : 'not answering'}`);
  console.log(`  Services  ${running.split('\n').filter(Boolean).sort().join(', ') || 'stopped'}`);
  console.log(`  Runner    ${pid ? `running (pid ${pid})` : 'stopped'}`);
  if (!up || !pid) process.exitCode = 1;
}
