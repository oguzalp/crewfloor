import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runnerConfig } from './config.js';
import {
  cannotInstall,
  installPlan,
  installProgram,
  installQuestion,
  missingProgram,
  type InstallPlan,
} from './install-program.js';
import { runSetupCommand } from './setup-command.js';

/** One setup command seldom misses more; a bound keeps a broken one from asking forever. */
const MAX_INSTALLS = 5;

/** Kept from before the setup command starts until it succeeds, also over a runner restart. */
const pendingFile = (cwd: string) =>
  path.join(runnerConfig.state, 'setup', createHash('sha256').update(cwd).digest('hex'));

/** Whether an earlier run's setup command did not finish in this folder. */
export const setupPending = (cwd: string) =>
  fs.access(pendingFile(cwd)).then(
    () => true,
    () => false,
  );

type Setup = {
  command: string;
  cwd: string;
  signal: AbortSignal;
  /** Asks a person in the approval inbox. */
  approve: (question: string) => Promise<boolean>;
  note: (message: string) => Promise<unknown>;
  install?: (plan: InstallPlan, dir: string) => Promise<void>;
};

/**
 * #28: runs the project's setup command. When it stops because a program is missing, a person is
 * asked whether to install it, and the command runs again. Any other failure fails the run.
 */
export async function setUpProject(setup: Setup) {
  const { command, cwd, signal, install = installProgram } = setup;
  const pending = pendingFile(cwd);
  await fs.mkdir(path.dirname(pending), { recursive: true });
  await fs.writeFile(pending, cwd, { mode: 0o600 });
  const asked = new Set<string>();
  for (;;) {
    try {
      const output = await runSetupCommand(command, cwd, signal);
      await fs.rm(pending, { force: true });
      return output;
    } catch (e: any) {
      const program = signal.aborted ? null : await missingProgram(e.message);
      if (!program || asked.has(program) || asked.size >= MAX_INSTALLS) throw e;
      asked.add(program);
      const failed = (why: string) => new Error(`${why}\n\n${e.message}`, { cause: e });
      const plan = await installPlan(program, cwd);
      if (!plan) throw failed(cannotInstall(program));
      if (!(await setup.approve(installQuestion(plan, runnerConfig.tools))))
        throw signal.aborted ? e : failed(`Installing ${program} was not allowed.`);
      await setup.note(`Installing ${program}…`);
      await install(plan, runnerConfig.tools).catch((x: Error) => {
        throw failed(`${program} could not be installed: ${x.message}`);
      });
      await setup.note(`Installed ${program}. The setup command starts again.`);
    }
  }
}
