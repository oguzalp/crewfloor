const RETRY_MS = 60 * 60_000;

/**
 * Whether this runner should stop, so that its service starts the control plane's version (#269).
 * The work is done by `install.sh --update`, which start.sh runs before every start; it sets the two
 * variables. A runner that was started in another way has no version and never updates itself.
 */
export function updateDue(
  latest: unknown,
  idle: boolean,
  runningMs: number,
  env: Record<string, string | undefined> = process.env,
) {
  const installed = env.CREWFLOOR_RUNNER_VERSION;
  if (!installed || typeof latest !== 'string' || !latest || latest === installed) return false;
  // The update that was tried at this start failed: work on with this version for a while.
  if (env.CREWFLOOR_UPDATE_FAILED && runningMs < RETRY_MS) return false;
  return idle;
}
