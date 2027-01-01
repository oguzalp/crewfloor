import { execFile } from 'node:child_process';
import os from 'node:os';
import { z } from 'zod';
import { redact } from '@crewfloor/shared';
import { providerEnvironment } from './config.js';

/** `claude plugin …` (#4), checked against Claude Code 2.1.358. */
const timeoutMs = 120_000;

/** With these set, Claude Code takes itself for part of another session and refuses some steps. */
const sessionVariables = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
];

function environment(configDir?: string) {
  const env = providerEnvironment('claude');
  for (const key of sessionVariables) delete env[key];
  // Nobody can answer a question from Git here.
  env.GIT_TERMINAL_PROMPT = '0';
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}

type Output = { code: number; stdout: string; stderr: string };
/** Runs `claude plugin <args>` without a shell, away from any project's own settings. */
function claudePlugin(args: string[], configDir?: string): Promise<Output> {
  return new Promise((resolve, reject) => {
    execFile(
      'claude',
      ['plugin', ...args],
      {
        cwd: os.homedir(),
        env: environment(configDir),
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT')
          return reject(new Error('Claude Code is not installed on the runner machine'));
        if (error?.killed) return reject(new Error('Claude Code took too long and was stopped'));
        resolve({ code: error ? 1 : 0, stdout, stderr });
      },
    ).stdin?.end();
  });
}

const resultSchema = z.object({
  outcome: z.string(),
  message: z.string().optional(),
  failureCode: z.string().nullish(),
  marketplace: z.string().optional(),
  shownCommand: z.object({ command: z.string(), sha256: z.string() }).optional(),
});
export type PluginCliResult = z.infer<typeof resultSchema>;

/** The result is one JSON line, sometimes after lines of text. */
function resultLine(stdout: string) {
  const line = stdout
    .split('\n')
    .reverse()
    .find((x) => x.startsWith('{'));
  if (!line) return undefined;
  try {
    return resultSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

/** One change or install; a failure is returned, since a refused command is a normal answer. */
export async function pluginCli(args: string[], configDir?: string): Promise<PluginCliResult> {
  const { code, stdout, stderr } = await claudePlugin([...args, '--json'], configDir);
  const result = resultLine(stdout);
  if (result) return result;
  const text = (stderr.trim() || stdout.trim()).slice(-1000);
  return {
    outcome: 'failed',
    message: /unknown option/.test(text)
      ? 'Claude Code on the runner machine is too old for this. Update it, then try again.'
      : text || `claude plugin ended with code ${code} and no message`,
  };
}

/** The same, for steps whose failure ends the job. */
export async function pluginCliOk(args: string[], configDir?: string) {
  const result = await pluginCli(args, configDir);
  if (result.outcome !== 'ok') throw new Error(redact(result.message || 'Claude Code failed'));
  return result;
}

const availableSchema = z.object({
  installed: z.array(z.object({ id: z.string() })),
  available: z.array(
    z.object({
      pluginId: z.string(),
      name: z.string(),
      description: z.string().nullish(),
      marketplaceName: z.string(),
      installCount: z.number().nullish(),
    }),
  ),
});
export type AvailablePlugins = z.infer<typeof availableSchema>;

/** Every plugin in the lists this machine knows; installed ones are named apart. */
export async function availablePlugins(): Promise<AvailablePlugins> {
  const { stdout, stderr } = await claudePlugin(['list', '--available', '--json']);
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error(redact(stderr.trim().slice(-1000) || 'Claude Code did not list its plugins'));
  }
  const parsed = availableSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Claude Code listed its plugins in an unknown format');
  return parsed.data;
}
