import type { Runner } from '@crewfloor/shared';

/** #272: whose Claude Code and Codex sign-ins a runner has; only a hosted Crewfloor asks. */
export const signInLabel = (r: Pick<Runner, 'signIn' | 'signInOwner'>) =>
  r.signIn === 'mine'
    ? 'Yours'
    : r.signIn === 'other'
      ? (r.signInOwner ?? 'Another person')
      : 'Off';

/** Runners a project can be bound to: the API refuses a revoked one. */
export const liveRunners = (runners: Runner[]) => runners.filter((r) => !r.revokedAt);

/** Whether other machines can reach this address: not when it names the computer itself. */
export const reachable = (origin: string) =>
  origin.startsWith('https:') &&
  !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);

export type SetupTarget = 'linux' | 'mac';
/** #269: the command that sets a machine up as a runner; its code works once. */
export const installCommand = (
  origin: string,
  code: string,
  target: SetupTarget,
  ownUser = false,
) =>
  `curl -fsSL ${origin}/api/v1/runner/install.sh | ${target === 'linux' ? 'sudo ' : ''}bash -s -- --url ${origin} --code ${code}` +
  (target === 'linux' && ownUser ? ' --own-user' : '');

export type SetupStage = 'waiting' | 'installing' | 'online' | 'expired';
/**
 * How far a setup is. The runner's old token can count as online for some seconds after the code was
 * used, so only a heartbeat later than the one known then (`seenAtUse`) means it is connected.
 */
export function setupStage(
  runner: Pick<Runner, 'setupPending' | 'online' | 'lastSeenAt'> | undefined,
  known: { used: boolean; listed: boolean; seenAtUse: string | null | undefined },
): SetupStage {
  if (!runner) return 'waiting';
  if (!known.used) return known.listed && !runner.setupPending ? 'expired' : 'waiting';
  const heard = known.seenAtUse !== undefined && runner.lastSeenAt !== known.seenAtUse;
  return runner.online && heard ? 'online' : 'installing';
}

/** The command that starts a remote runner; the token sits only in this one-time dialog. */
export const runnerSetup = (token: string) =>
  `API_URL=https://<your-crewfloor-host> RUNNER_TOKEN=${token} PROJECT_ROOTS=/path/to/projects pnpm runner`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The API counts active runs only while revoking, so the prompt names the projects and the
// notice afterwards names the runs actually interrupted.
export const revokePrompt = (r: Pick<Runner, 'name' | 'projectCount'>) =>
  `Revoke ${r.name}? Its next request is refused. Every active run of its ${plural(r.projectCount, 'project')} ends interrupted and is not retried.`;

export const revokedNotice = ({ interrupted, failed }: { interrupted: number; failed: number }) =>
  `Runner revoked; ${plural(interrupted, 'run')} interrupted` +
  (failed ? `, ${failed} could not be interrupted (see the API log)` : '');

/** Not the default, and not the runner from .env (it has no token prefix): the API refuses both. */
export const canDeleteRunner = (r: Pick<Runner, 'isDefault' | 'prefix'>) =>
  !r.isDefault && !!r.prefix;

export const deletePrompt = (r: Pick<Runner, 'name'>) =>
  `Delete ${r.name}? Its token stops working for good. Only a runner without projects can be deleted.`;

/** What a project's runner select offers: the live runners, and its own one if that is revoked. */
export const runnerChoices = (runners: Runner[], current: string) =>
  runners.filter((r) => !r.revokedAt || r.id === current);
