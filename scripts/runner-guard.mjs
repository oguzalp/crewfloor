/**
 * Refuses a restore while the host runner is alive, unless that runner started this restore
 * itself (it paused its loop and passed its own PID in CREWFLOOR_RESTORE_BY_RUNNER).
 */
export async function refuseRunningRunner({ readPid, kill, env = process.env }) {
  let pid;
  try {
    pid = Number(await readPid());
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  if (env.CREWFLOOR_RESTORE_BY_RUNNER === String(pid)) return;
  try {
    kill(pid, 0);
  } catch (e) {
    if (e.code === 'ESRCH') return;
    throw e;
  }
  throw new Error('Stop the host runner before restoring');
}

/**
 * Decides what start:local does with the host runner. A runner of unknown rev counts as stale;
 * one with commands in flight is never stopped, because SIGTERM would abort live runs.
 */
export function runnerStartAction({ alive, runningRev, checkoutRev, inFlight }) {
  if (!alive) return 'start';
  if (runningRev && runningRev === checkoutRev) return 'keep';
  return inFlight > 0 ? 'keep-busy' : 'restart';
}
