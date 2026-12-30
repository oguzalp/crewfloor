import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { doctor } from './doctor.mjs';
import { dropExtensionSchemas } from './extension-schemas.mjs';
import { refuseRunningRunner, runnerStartAction } from './runner-guard.mjs';
import { commandsInFlight, runnerPid, stopRunner } from './runner-state.mjs';
const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
const command = process.argv[2];
const cli = process.env.CREWFLOOR_CLI === '1';
// Its users get the reason; a stack trace says nothing to them.
if (cli)
  process.on('uncaughtException', (e) => {
    console.error(e.message);
    process.exit(1);
  });
// Runs a client inside the db container against its configured database (POSTGRES_DB).
const inDb = (args) => [
  'compose',
  'exec',
  '-T',
  'db',
  'sh',
  '-c',
  'PGUSER="$POSTGRES_USER" PGDATABASE="$POSTGRES_DB" exec "$@"',
  'sh',
  ...args,
];
function run(bin, args, options = {}) {
  const r = spawnSync(bin, args, { stdio: 'inherit', ...options });
  if (r.status !== 0) throw new Error(`${bin} exited ${r.status}`);
}
if (command === 'start') {
  run(process.execPath, ['scripts/setup.mjs']);
  // An installed release has its images already (#165): scripts/cli/images.mjs pulled them.
  const build = process.env.CREWFLOOR_IMAGES === 'ready' ? '--no-build' : '--build';
  run('docker', ['compose', 'up', '-d', build]);
  await fs.mkdir('.local', { recursive: true });
  const log = await fs.open('.local/runner.log', 'a');
  const revFile = '.local/runner/runner.rev';
  const pid = await runnerPid(root);
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  const checkoutRev = git.status === 0 ? git.stdout.trim() : null;
  const runningRev = await fs.readFile(revFile, 'utf8').then(
    (s) => s.trim() || null,
    () => null,
  );
  const short = (rev) => rev?.slice(0, 7) ?? 'unknown';
  const inFlight = pid === null ? 0 : await commandsInFlight(root);
  const action = runnerStartAction({ alive: pid !== null, runningRev, checkoutRev, inFlight });
  if (action === 'restart') await stopRunner(root);
  if (action === 'start' || action === 'restart') {
    // Resolved from the runner's own package: an installed copy (#165) has no root dependencies.
    const tsx = createRequire(path.join(root, 'apps/runner/package.json')).resolve('tsx');
    const args = ['--import', pathToFileURL(tsx).href, 'apps/runner/src/index.ts'];
    const child = spawn(process.execPath, args, {
      cwd: root,
      detached: true,
      stdio: ['ignore', log.fd, log.fd],
    });
    child.unref();
    // The runner creates this folder itself, but not before this write on a fresh clone.
    await fs.mkdir('.local/runner', { recursive: true });
    if (checkoutRev) await fs.writeFile(revFile, checkoutRev);
    else await fs.rm(revFile, { force: true });
  }
  if (action === 'keep') console.log(`Host runner is up to date (${short(runningRev)}).`);
  if (action === 'restart')
    console.log(`Restarted the host runner: ${short(runningRev)} → ${short(checkoutRev)}.`);
  if (action === 'keep-busy')
    console.log(
      `Kept the old host runner (${short(runningRev)}; checkout is ${short(checkoutRev)}): ${inFlight} runs in progress. Run ${cli ? 'crewfloor restart' : 'pnpm stop:local && pnpm start:local'} after they finish.`,
    );
  // The crewfloor command (#165) waits for the services and prints its own next step.
  if (!cli)
    console.log(
      'Open http://127.0.0.1:4311 and create your account (first time: APP_TOKEN from .env), or sign in.',
    );
} else if (command === 'stop') {
  await stopRunner(root);
  run('docker', ['compose', 'stop']);
} else if (command === 'doctor') {
  // Only RUNNER_TOKEN comes from .env, so the environment checks see the same env as before.
  const file = await fs.readFile('.env', 'utf8').then(parseEnv, () => ({}));
  const env = { ...process.env, RUNNER_TOKEN: process.env.RUNNER_TOKEN || file.RUNNER_TOKEN };
  const args = process.argv.slice(3);
  const healthy = await doctor({ run, fetch, env, log: console.log, args });
  if (!healthy) process.exitCode = 1;
} else if (command === 'backup') {
  await fs.mkdir('backups', { recursive: true });
  const dest = path.resolve(
    'backups',
    `crewfloor-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`,
  );
  const file = await fs.open(dest, 'wx', 0o600);
  try {
    run('docker', inDb(['pg_dump', '--clean', '--if-exists', '--no-owner']), {
      stdio: ['ignore', file.fd, 'inherit'],
    });
  } finally {
    await file.close();
  }
  console.log(
    `Database backup: ${dest}. Worktrees and runner journal remain in .local/runner; back them up separately while stopped.`,
  );
} else if (command === 'restore') {
  const file = process.argv[3];
  if (!file || !process.argv.includes('--confirm'))
    throw new Error(
      'Usage: pnpm restore /absolute/backup.sql --confirm (replaces local application data; stop services first)',
    );
  const running = spawnSync('docker', ['compose', 'ps', '--status', 'running', '--services'], {
    encoding: 'utf8',
  });
  if (running.status !== 0) throw new Error('Could not inspect application services');
  if (running.stdout.split(/\s+/).some((name) => ['api', 'worker', 'web'].includes(name)))
    throw new Error('Stop api, worker, web and the host runner before restoring. Keep db running.');
  await refuseRunningRunner({
    readPid: () => fs.readFile('.local/runner/runner.pid', 'utf8'),
    kill: (pid, signal) => process.kill(pid, signal),
  });
  const input = await fs.open(path.resolve(file), 'r');
  try {
    run(
      'docker',
      inDb([
        'psql',
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '--single-transaction',
        // pg_dump --clean cannot individually drop inherited partition constraints.
        // Remove the owned queue schema first; rollback restores it if any SQL fails.
        '-c',
        'DROP SCHEMA IF EXISTS pgboss CASCADE;',
        '-c',
        dropExtensionSchemas,
        '-f',
        '-',
        '-c',
        "SET search_path TO public; UPDATE runs SET status='interrupted',error='Restored from backup; review before retrying',updated_at=now() WHERE status IN ('queued','dispatching','running','waiting_approval'); UPDATE commands SET status='done' WHERE status IN ('pending','accepted'); UPDATE approvals SET decision='deny',resolved_at=now() WHERE decision IS NULL; UPDATE schedules SET enabled=false; UPDATE sessions SET status='unknown' WHERE managed=true; DELETE FROM settings WHERE key='runner';",
      ]),
      { stdio: [input.fd, 'inherit', 'inherit'] },
    );
  } finally {
    await input.close();
  }
  console.log(
    'Restored. Schedules are paused and uncertain runs require explicit review before retrying.',
  );
} else throw new Error('Unknown command');
