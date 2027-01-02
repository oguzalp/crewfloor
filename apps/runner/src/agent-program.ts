import type { RunInput } from '@crewfloor/shared';
import { CODEX_TESTED_VERSION } from './codex.js';
import { runnerConfig } from './config.js';
import { installProgram, installQuestion, onPath, type InstallPlan } from './install-program.js';

/**
 * The program this run's agent is, when Crewfloor can install it and it works right after: one
 * that needs its own sign-in on the machine would only fail later. Null for every other run.
 */
export function agentProgram(input: Pick<RunInput, 'provider' | 'connection'>): InstallPlan | null {
  // The major version that the ACP runtime was tried with (docs/VERIFICATION.md).
  if (input.provider === 'acp')
    return { program: runnerConfig.opencode, tool: 'opencode', version: '2', npm: '@opencode/cli' };
  const key = input.connection && !input.connection.kind.endsWith('_local_login');
  if (input.provider === 'codex' && key)
    return {
      program: runnerConfig.codex,
      tool: 'codex',
      version: CODEX_TESTED_VERSION,
      npm: '@openai/codex',
    };
  return null;
}

type Ask = {
  /** Asks a person in the approval inbox. */
  approve: (question: string) => Promise<boolean>;
  note: (message: string) => Promise<unknown>;
  install?: (plan: InstallPlan, dir: string) => Promise<void>;
};

/**
 * Before the agent starts: offers to install its program when the machine lacks it. True when it
 * was installed now. Throws after a no or a failed installation, which fails the run.
 */
export async function ensureAgentProgram(
  input: Pick<RunInput, 'provider' | 'connection'>,
  { approve, note, install = installProgram }: Ask,
) {
  const plan = agentProgram(input);
  // A name that somebody set to a path (OPENCODE_BIN, CODEX_BIN) is theirs to install.
  if (!plan || plan.program !== plan.tool || (await onPath(plan.program))) return false;
  if (!(await approve(installQuestion(plan, runnerConfig.tools))))
    throw new Error(
      `${plan.program} is missing on the runner's machine and installing it was not allowed.`,
    );
  await note(`Installing ${plan.program}…`);
  await install(plan, runnerConfig.tools).catch((e: Error) => {
    throw new Error(`${plan.program} could not be installed: ${e.message}`, { cause: e });
  });
  await note(`Installed ${plan.program}.`);
  return true;
}
