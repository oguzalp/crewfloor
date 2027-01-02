import os from 'node:os';
import { controlPlaneSecrets, runnerConfig } from './config.js';
import { exec } from './workspace.js';

// OpenCode loads its own model list first; a stuck start is cut off here.
const TIMEOUT_MS = 30_000;

/** Runs OpenCode on the host, outside any project, and returns what it prints. */
const runOpencode = async (args: string[]) => {
  const env = { ...process.env };
  for (const key of controlPlaneSecrets) delete env[key];
  const { stdout } = await exec(runnerConfig.opencode, args, {
    env,
    cwd: os.homedir(),
    timeout: TIMEOUT_MS,
  });
  return stdout;
};
export type OpencodeCommand = typeof runOpencode;

/**
 * The models of OpenCode's own sign-in and config on the host, as `<provider>/<model id>`.
 * Nothing is sent to a model.
 */
export async function opencodeModelIds(run: OpencodeCommand = runOpencode) {
  const version = await run(['--version']).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    throw new Error(
      "OpenCode is not on the runner's machine yet; the first run offers to install it",
    );
  });
  // From version 2 `models` starts a background service that stays, unless it runs standalone.
  const major = Number(/(\d+)\.\d+\.\d+/.exec(version)?.[1] ?? 2);
  const out = await run(['models', ...(major >= 2 ? ['--standalone'] : [])]);
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[\w.-]+\/\S+$/.test(line));
}
