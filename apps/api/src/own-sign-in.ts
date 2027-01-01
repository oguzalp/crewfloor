import type { TransactionSql } from 'postgres';
import { config } from './config.js';

/** The person who started a piece of work; null when nobody is known. */
export type Starter = string | null;
type SignInRunner = { name: string; signInOwnerId: Starter };

/** An agent without a connection runs on the CLI's own sign-in, as one with a sign-in connection does. */
export const paidBy = (kind: string | undefined, runtime: string) =>
  kind ?? (['claude', 'codex'].includes(runtime) ? `${runtime}_local_login` : undefined);

const tools: Record<string, string> = {
  claude_local_login: 'Claude Code',
  codex_local_login: 'Codex',
};

/**
 * #272: why a run may not use its connection on a hosted control plane, or null. An API key pays
 * for itself. A runner's own Claude Code or Codex sign-in pays only for runs that its owner
 * started, so nobody's plan is spent by another person. A run without an agent stays refused (#69).
 */
export function signInRefusal(
  kind: string | undefined,
  runner: SignInRunner | undefined,
  startedBy: Starter,
) {
  if (!config.hosted || (kind && !kind.endsWith('_local_login'))) return null;
  const tool = tools[kind ?? ''];
  if (!tool || !runner)
    return "Hosted Crewfloor needs an API-key connection; pick one in the agent's settings";
  const signIn = `the ${tool} sign-in on runner "${runner.name}"`;
  const orKey = 'or give the agent an API-key connection';
  if (!runner.signInOwnerId)
    return `This agent needs ${signIn}, which is not switched on. The person who signed in there can do it in Settings → Runners → Edit, ${orKey}`;
  if (!startedBy)
    return `Nobody is known to have started this, so it cannot use ${signIn}. Switch the schedule or workflow off and on again, ${orKey}`;
  if (startedBy !== runner.signInOwnerId)
    return `Only the person who owns ${signIn} can start runs with it. Ask them to start this, ${orKey}`;
  return null;
}

/** `signInRefusal()` for a run of this project, which uses the project's runner. */
export async function projectSignInRefusal(
  tx: TransactionSql,
  projectId: string,
  kind: string | undefined,
  startedBy: Starter,
) {
  if (!config.hosted) return null;
  const [runner] = await tx<SignInRunner[]>`
    SELECT r.name, r.sign_in_owner_id AS "signInOwnerId"
    FROM projects p JOIN runners r ON r.id = p.runner_id WHERE p.id = ${projectId}`;
  return signInRefusal(kind, runner, startedBy);
}
