import { spawn } from 'node:child_process';
import { providerEnvironment } from './config.js';

const TAIL = 8000;
export const SETUP_TIMEOUT_MS = 15 * 60_000;

/**
 * #28: runs the project's setup command (for example `pnpm install && pnpm build`) in a new
 * worktree before the agent starts. The command is the project owner's, set in project settings;
 * it gets the host environment without Crewfloor's own secrets. Resolves with the output tail;
 * a non-zero exit, a timeout or a cancel rejects with that tail, which fails the run.
 */
export function runSetupCommand(
  command: string,
  cwd: string,
  signal?: AbortSignal,
  timeoutMs = SETUP_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const windows = process.platform === 'win32';
    const child = spawn(
      windows ? 'cmd.exe' : '/bin/sh',
      windows ? ['/d', '/s', '/c', command] : ['-c', command],
      {
        cwd,
        env: providerEnvironment('claude'),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: !windows,
      },
    );
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-TAIL);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const stop = () => {
      try {
        // The whole process group: a build spawns children of its own.
        if (!windows && child.pid) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {
        /* Already gone. */
      }
    };
    let why = '';
    const timer = setTimeout(() => {
      why = `timed out after ${Math.round(timeoutMs / 60_000)} min`;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      why = 'cancelled';
      stop();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`Setup command could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const tail = output.trim();
      if (!why && code === 0) return resolve(tail);
      const reason = why || `exited with code ${code}`;
      reject(new Error(`Setup command ${reason}${tail ? `:\n${tail}` : ''}`));
    });
  });
}
