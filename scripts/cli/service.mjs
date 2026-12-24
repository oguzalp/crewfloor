import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commandsInFlight, runnerPid } from '../runner-state.mjs';
import { imagesReady } from './images.mjs';
import { ensureProjectsFolder, readEnv } from './install.mjs';
import { CliError, openBrowser, preflight, run } from './system.mjs';

export const APP_URL = 'http://127.0.0.1:4311';
const API_URL = 'http://127.0.0.1:4310/api/v1';

/**
 * Runs scripts/local.mjs; false when it failed. The installer's private Node goes last on the PATH,
 * for tools the runner starts by name.
 */
export function script(root, ...args) {
  const nodeDir = path.dirname(process.execPath);
  const PATH = `${process.env.PATH}${path.delimiter}${nodeDir}`;
  const env = { ...process.env, CREWFLOOR_CLI: '1', PATH };
  const file = path.join(root, 'scripts/local.mjs');
  const r = spawnSync(process.execPath, [file, ...args], { cwd: root, stdio: 'inherit', env });
  return r.status === 0;
}
export function local(root, ...args) {
  if (!script(root, ...args))
    throw new CliError(`Crewfloor could not finish "${args[0]}"; see above.`);
}
export const compose = (root, ...args) => run('docker', ['compose', ...args], { cwd: root });

const ok = (url) =>
  fetch(url, { signal: AbortSignal.timeout(3000) }).then(
    (r) => r.status < 500,
    () => false,
  );
export const healthy = async () => (await ok(`${API_URL}/health`)) && (await ok(APP_URL));

async function waitHealthy(timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await healthy())) {
    if (Date.now() > deadline)
      throw new CliError(
        'Crewfloor started but does not answer yet. Look at: crewfloor logs api, crewfloor logs web',
      );
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** The token goes after `#`, which browsers never send to a server. */
export const setupUrl = (token) => `${APP_URL}/#setup=${encodeURIComponent(token)}`;

/** The setup token while no account exists; null afterwards or when the API cannot say. */
async function setupToken(root) {
  const status = await fetch(`${API_URL}/auth/status`, { signal: AbortSignal.timeout(3000) }).then(
    (r) => (r.ok ? r.json() : null),
    () => null,
  );
  return status?.setupRequired ? ((await readEnv(root)).APP_TOKEN ?? null) : null;
}

export async function open(root) {
  if (!(await healthy())) throw new CliError('Crewfloor is not running. Start it: crewfloor start');
  const token = await setupToken(root);
  console.log(`Crewfloor is at ${APP_URL}`);
  openBrowser(token ? setupUrl(token) : APP_URL);
}

async function waitRunner(root, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while ((await runnerPid(root)) === null) {
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 300));
  }
  return true;
}

export async function start(root) {
  await preflight(root, { ports: true });
  await ensureProjectsFolder(root);
  if (await imagesReady(root)) process.env.CREWFLOOR_IMAGES = 'ready';
  local(root, 'start');
  await waitHealthy();
  // It writes its pid only after its own checks, so a missing one means a bad setting.
  if (!(await waitRunner(root)))
    throw new CliError('The host runner did not start. See why: crewfloor logs runner');
  console.log(`\nCrewfloor is running at ${APP_URL}`);
  const token = await setupToken(root);
  if (!token) return;
  console.log(`\nCreate your account there. Your one-time setup token:\n\n  ${token}\n`);
  openBrowser(setupUrl(token));
}

/** Stopping the runner aborts its runs, so that is never a side effect. */
export async function refuseActiveRuns(root, { force = false, command }) {
  if (force || (await runnerPid(root)) === null) return;
  const active = await commandsInFlight(root);
  if (active === 0) return;
  const hint = command ? ` To stop them anyway: crewfloor ${command} --force` : '';
  throw new CliError(`${active} run(s) are in progress. Let them finish first.${hint}`);
}

export async function stop(root) {
  local(root, 'stop');
}
