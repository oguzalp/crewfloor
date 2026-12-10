import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { runnerConfig } from './config.js';

const offsetSchema = z.object({
  offset: z.number().int().nonnegative(),
  ino: z.number(),
  dev: z.number(),
  size: z.number().int().nonnegative(),
  skipping: z.boolean().optional(),
});
const sessionSchema = z.object({
  /** Which tail reads it; state written before #239 is Claude's. */
  provider: z.enum(['claude', 'codex']).default('claude'),
  /** Real path of the session transcript. */
  path: z.string(),
  /** The session's project folder, for events that name no hook. */
  cwd: z.string(),
  /** Last hook for the session; follow-up passes read only recently touched sessions. */
  touchedAt: z.number(),
  /** Read offsets per real file path: the session transcript and its subagent transcripts. */
  files: z.record(z.string(), offsetSchema),
});
const stateSchema = z.record(z.string(), sessionSchema);
/** Tail state per root session id (Claude or Codex). */
export type TailState = z.infer<typeof stateSchema>;
export type TailSession = z.infer<typeof sessionSchema>;

const MAX_SESSIONS = 200;
const stateFile = () => path.join(runnerConfig.state, 'transcript-tail.json');

/** A missing or damaged file starts empty: transcripts are re-read and the API drops repeats. */
export async function readTailState(): Promise<TailState> {
  try {
    return stateSchema.parse(JSON.parse(await fs.readFile(stateFile(), 'utf8')));
  } catch {
    return {};
  }
}

/** Writes atomically, keeping the most recently touched sessions only. */
export async function writeTailState(state: TailState) {
  const kept = Object.entries(state)
    .sort(([, a], [, b]) => b.touchedAt - a.touchedAt)
    .slice(0, MAX_SESSIONS);
  await fs.mkdir(runnerConfig.state, { recursive: true });
  const tmp = `${stateFile()}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
  await fs.rename(tmp, stateFile());
}
