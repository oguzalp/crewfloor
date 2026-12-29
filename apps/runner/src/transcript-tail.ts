import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ExternalContentItem } from '@crewfloor/shared';
import { within } from './workspace.js';

/** What one transcript line contributes; `agentId` names the subagent the line belongs to. */
export type TranscriptLine = {
  items: ExternalContentItem[];
  agentId?: string;
  /** A subagent line whose agent is unknown, kept on the parent session with a marker. */
  unattributed?: boolean;
  model?: string;
  /** Tokens the model read for this turn: the session's current context size. */
  contextTokens?: number;
  /** The model's context window, when the provider reports it (Codex). */
  contextWindow?: number;
};

/** Where one transcript file was read up to; `ino`/`dev` detect a replaced file. */
export type FileOffset = {
  offset: number;
  ino: number;
  dev: number;
  size: number;
  /** The last pass stopped inside a line over the cap: drop up to the next newline. */
  skipping?: boolean;
};

/** Bytes read per pass over all files of a session; the rest is read on the next pass. */
export const TAIL_BUDGET_BYTES = 4 * 1024 * 1024;

export class TranscriptPathError extends Error {}

/** `$CLAUDE_CONFIG_DIR/projects` and `~/.claude/projects`, the only folders read from. */
export function transcriptRoots() {
  const roots = [path.join(os.homedir(), '.claude', 'projects')];
  if (process.env.CLAUDE_CONFIG_DIR)
    roots.unshift(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'));
  return roots;
}

/**
 * The real path of a transcript a hook named. Throws `TranscriptPathError` unless it resolves,
 * after every symlink, to a regular `.jsonl` (or `extension`) file inside one of `roots` (named `folder`).
 */
export async function resolveTranscript(
  file: string,
  roots = transcriptRoots(),
  folder = 'the Claude projects folder',
  extension = '.jsonl',
) {
  if (!path.isAbsolute(file) || file.includes('\0') || !file.endsWith(extension))
    throw new TranscriptPathError('Not a transcript path');
  const real = await fs.realpath(file).catch(() => {
    throw new TranscriptPathError('Transcript not found');
  });
  const realRoots = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
  if (!realRoots.some((root) => root && within(root, real) && real !== root))
    throw new TranscriptPathError(`Transcript is outside ${folder}`);
  if (!real.endsWith(extension) || !(await fs.stat(real)).isFile())
    throw new TranscriptPathError('Transcript is not a regular file');
  return real;
}

/**
 * Subagent transcripts of a session (`<session>/subagents/agent-<id>.jsonl`, written next to the
 * session file by current Claude Code), each validated like the session transcript.
 */
export async function subagentTranscripts(sessionFile: string, roots = transcriptRoots()) {
  const dir = path.join(sessionFile.slice(0, -'.jsonl'.length), 'subagents');
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const files: { agentId: string; file: string }[] = [];
  for (const name of names.sort()) {
    const match = /^agent-([\w-]{1,200})\.jsonl$/.exec(name);
    if (!match || files.length >= 50) continue;
    const file = await resolveTranscript(path.join(dir, name), roots).catch(() => null);
    if (file) files.push({ agentId: match[1], file });
  }
  return files;
}

/**
 * Reads the complete lines appended since `previous`, at most `budget` bytes. A different inode
 * or a file shorter than the offset means it was replaced or truncated: reading restarts at 0
 * and the API drops items it already stored (by key). A partial last line waits for its newline.
 */
export async function readNewLines(
  file: string,
  previous: FileOffset | undefined,
  budget: number,
  maxLine = TAIL_BUDGET_BYTES,
) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new TranscriptPathError('Transcript is not a regular file');
    const replaced =
      !previous ||
      previous.ino !== stat.ino ||
      previous.dev !== stat.dev ||
      stat.size < previous.offset;
    let offset = replaced ? 0 : previous.offset;
    let skipping = replaced ? false : !!previous.skipping;
    const state = (): FileOffset => ({
      offset,
      ino: stat.ino,
      dev: stat.dev,
      size: stat.size,
      skipping,
    });
    const length = Math.min(stat.size - offset, budget);
    if (length <= 0) return { lines: [] as string[], state: state(), bytes: 0 };
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    const end = buffer.subarray(0, bytesRead).lastIndexOf(0x0a);
    if (end < 0) {
      // No newline: wait for the line to finish, unless it alone is over the per-pass cap.
      if (bytesRead < maxLine) return { lines: [], state: state(), bytes: bytesRead };
      offset += bytesRead;
      skipping = true;
      return { lines: [], state: state(), bytes: bytesRead };
    }
    const lines = buffer.subarray(0, end).toString('utf8').split('\n');
    if (skipping) lines.shift();
    offset += end + 1;
    skipping = false;
    return { lines: lines.filter((line) => line.trim()), state: state(), bytes: bytesRead };
  } finally {
    await handle.close();
  }
}
