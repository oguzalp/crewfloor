import fs from 'node:fs/promises';
import path from 'node:path';
import { globalHookFile } from './local-observation.js';
import { resolveTranscript, TranscriptPathError } from './transcript-tail.js';

/** `$CODEX_HOME/sessions` (default `~/.codex/sessions`), next to the global Codex hooks file. */
export function codexSessionsRoot() {
  return path.join(path.dirname(globalHookFile('codex')), 'sessions');
}

const FOLDER = 'the Codex sessions folder';
/** Dated day folders searched, newest first, when a hook names no rollout file. */
const MAX_DAYS = 400;
const sessionIdPattern = /^[\w-]{1,200}$/;

/** Codex compresses the rollouts of older threads (#242). Only a whole load reads those. */
export const COMPRESSED = '.jsonl.zst';

/** Codex names a rollout `rollout-<timestamp>-<thread id>.jsonl`. */
export function isRolloutOf(file: string, sessionId: string, extension = '.jsonl') {
  const name = path.basename(file);
  return (
    sessionIdPattern.test(sessionId) &&
    name.startsWith('rollout-') &&
    name.endsWith(`-${sessionId}${extension}`)
  );
}

/**
 * The real path of a session's rollout file. Throws `TranscriptPathError` unless it resolves to
 * a regular `.jsonl` under the Codex sessions folder whose name carries the session id, so a
 * hook can never point the tail at another session's file or anything else.
 */
export async function resolveRollout(file: string, sessionId: string, root = codexSessionsRoot()) {
  const extension = file.endsWith(COMPRESSED) ? COMPRESSED : '.jsonl';
  const real = await resolveTranscript(file, [root], FOLDER, extension);
  if (!isRolloutOf(real, sessionId, extension))
    throw new TranscriptPathError('Transcript is not the rollout of this session');
  return real;
}

async function datedDirs(parent: string, pattern: RegExp) {
  const names = await fs.readdir(parent).catch(() => [] as string[]);
  return names
    .filter((name) => pattern.test(name))
    .sort()
    .reverse()
    .map((name) => path.join(parent, name));
}

/** Finds `YYYY/MM/DD/rollout-*-<session id>.jsonl`, newest day first; null when absent. */
export async function findCodexRollout(
  sessionId: string,
  root = codexSessionsRoot(),
  extension = '.jsonl',
) {
  if (!sessionIdPattern.test(sessionId)) return null;
  let days = 0;
  for (const year of await datedDirs(root, /^\d{4}$/))
    for (const month of await datedDirs(year, /^\d{2}$/))
      for (const day of await datedDirs(month, /^\d{2}$/)) {
        if (++days > MAX_DAYS) return null;
        const names = await fs.readdir(day).catch(() => [] as string[]);
        const name = names.find((n) => isRolloutOf(n, sessionId, extension));
        if (name) return path.join(day, name);
      }
  return null;
}
