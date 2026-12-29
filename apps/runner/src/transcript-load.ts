import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { redact, type LoadTranscriptCommand } from '@crewfloor/shared';
import {
  readNewLines,
  TAIL_BUDGET_BYTES,
  transcriptRoots,
  TranscriptPathError,
  type FileOffset,
} from './transcript-tail.js';
import { COMPRESSED, findCodexRollout } from './codex-rollout-path.js';
import { toEvents, type OutboxEvent, type Target } from './transcript-outbox.js';
import { transcriptSources, type TranscriptSource } from './transcript-sources.js';

/** A longer file is read from its last 32 MB: the API keeps at most 20 MB of a session anyway. */
export const LOAD_MAX_BYTES = 32 * 1024 * 1024;
/** Refuses a compressed file that would unpack to more than this. */
const DECOMPRESSED_MAX_BYTES = 256 * 1024 * 1024;

/** `<projects folder>/<project>/<session id>.jsonl`, for a session no hook named a file for. */
async function findClaudeTranscript(sessionId: string) {
  if (!/^[\w-]{1,200}$/.test(sessionId)) return undefined;
  for (const root of transcriptRoots())
    for (const project of await fs.readdir(root).catch(() => [] as string[])) {
      const file = path.join(root, project, `${sessionId}.jsonl`);
      if (
        await fs.access(file).then(
          () => true,
          () => false,
        )
      )
        return file;
    }
  return undefined;
}

async function locate({ provider, nativeId, transcriptPath }: LoadTranscriptCommand) {
  const file = await transcriptSources[provider].locate(nativeId, transcriptPath);
  if (file) return file;
  return provider === 'claude'
    ? findClaudeTranscript(nativeId)
    : findCodexRollout(nativeId, undefined, COMPRESSED);
}

/** The newest `max` bytes of a rollout Codex compressed, as whole lines. */
async function compressedLines(file: string, max: number) {
  // Node 22.15 added zstd; the app supports 22.12.
  if (!zlib.zstdDecompress)
    throw new Error('Codex compressed this session; Node.js 22.15 or newer is needed to read it');
  const { size } = await fs.stat(file);
  if (size > max) throw new Error('The compressed transcript is too large to read');
  const all = await promisify(zlib.zstdDecompress)(await fs.readFile(file), {
    maxOutputLength: DECOMPRESSED_MAX_BYTES,
  });
  if (all.length <= max) return all.toString('utf8').split('\n');
  const newest = all.subarray(all.length - max);
  return newest
    .subarray(newest.indexOf(0x0a) + 1)
    .toString('utf8')
    .split('\n');
}

/** The parsed lines of a file from its start, or from its last `max` bytes, one pass at a time. */
async function* passes(file: string, max: number) {
  if (file.endsWith(COMPRESSED)) {
    yield await compressedLines(file, max);
    return;
  }
  const stat = await fs.stat(file);
  let state: FileOffset | undefined;
  if (stat.size > max)
    // Starting inside a line: `skipping` drops the rest of it.
    state = {
      offset: stat.size - max,
      ino: stat.ino,
      dev: stat.dev,
      size: stat.size,
      skipping: true,
    };
  while (!state || state.offset < stat.size) {
    const read = await readNewLines(file, state, TAIL_BUDGET_BYTES);
    // No progress: the last line is still being written.
    if (read.state.offset === (state?.offset ?? 0)) return;
    state = read.state;
    yield read.lines;
  }
}

function collect(source: TranscriptSource, lines: string[], fallbackId: string) {
  const targets = new Map<string, Target>();
  for (const raw of lines) {
    const line = source.parse(raw);
    if (!line) continue;
    const id = line.agentId ?? fallbackId;
    const target = targets.get(id) ?? { items: [] };
    target.items.push(...line.items);
    if (line.model) target.model = line.model;
    if (line.contextTokens !== undefined) target.contextTokens = line.contextTokens;
    if (line.contextWindow !== undefined) target.contextWindow = line.contextWindow;
    targets.set(id, target);
  }
  return targets;
}

/** The last event of a load: tells the page it ended, and why when nothing could be read. */
function ended(command: LoadTranscriptCommand, at: string, error?: string): OutboxEvent {
  const id = randomUUID();
  return {
    id,
    runId: null,
    sourceId: `transcript:${id}`,
    sequence: 0,
    type: 'session',
    at,
    data: {
      nativeId: command.nativeId,
      provider: command.provider,
      evidence: 'history',
      transcript: true,
      transcriptLoad: { at, ...(error ? { error } : {}) },
    },
  };
}

/**
 * Reads a session's whole transcript when a person asks for it (#242): sessions known only from
 * history, from before monitoring, or whose content was deleted. The first event of each session
 * replaces its stored content, so items stay in the order they were written. The tail's read
 * offsets are left alone; items it sends again are dropped by key. Queues the outbox events in
 * order and never throws: a failure is reported on the session.
 */
export async function loadTranscript(
  command: LoadTranscriptCommand,
  queue: (event: OutboxEvent) => Promise<void>,
  max = LOAD_MAX_BYTES,
) {
  const at = new Date().toISOString();
  const source = transcriptSources[command.provider];
  const owner = command.nativeId;
  const seen = new Set<string>();
  let sequence = 0;
  const send = (event: OutboxEvent) => queue({ ...event, sequence: ++sequence });
  try {
    const found = await locate(command);
    if (!found) throw new TranscriptPathError('No transcript file for this session on this host');
    const root = await source.resolve(found, owner);
    const files = [{ file: root, agentId: owner }, ...(await source.subagents(root))];
    for (const { file, agentId } of files)
      for await (const lines of passes(file, max)) {
        const targets = collect(source, lines, agentId);
        for (const event of toEvents(command.provider, owner, command.path, at, targets)) {
          const id = String(event.data.nativeId);
          if (!seen.has(id)) event.data.transcriptReset = true;
          seen.add(id);
          await send(event);
        }
      }
    if (!seen.has(owner)) throw new Error('The transcript has no messages to show');
    await send(ended(command, at));
  } catch (e) {
    const reason = String(redact(e instanceof Error ? e.message : String(e))).slice(0, 300);
    await send(ended(command, at, reason));
  }
}
