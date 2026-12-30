import type { Runner } from '@crewfloor/shared';

/** Runners a project can be bound to: the API refuses a revoked one. */
export const liveRunners = (runners: Runner[]) => runners.filter((r) => !r.revokedAt);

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
