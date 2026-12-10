import { redact, type ExternalContentItem } from '@crewfloor/shared';
import { readNewLines, TAIL_BUDGET_BYTES } from './transcript-tail.js';
import { readTailState, writeTailState, type TailState } from './transcript-state.js';
import { toEvents, type OutboxEvent, type Target } from './transcript-outbox.js';
import { transcriptSources, type TranscriptProvider } from './transcript-sources.js';

export type { OutboxEvent } from './transcript-outbox.js';
/** A normalized Claude or Codex hook event, as `normalizeHook` returns it. */
type HookSession = {
  nativeId: string;
  parentId?: string;
  path: string;
  content?: ExternalContentItem[];
  transcriptPath?: string;
};

/** Kinds the transcript records itself; at Full the hook's copies are dropped while it reads. */
const transcriptKinds = new Set(['prompt', 'assistant', 'thinking', 'tool_call', 'tool_result']);
/** Sessions are re-read for a minute after their last hook: the provider may write after it. */
const FOLLOW_UP_MS = 60_000;

/** Reads every new line of a session and its subagents, grouped by the session they belong to. */
async function readSession(
  provider: TranscriptProvider,
  state: TailState,
  owner: string,
  transcript: string,
) {
  const source = transcriptSources[provider];
  const root = await source.resolve(transcript, owner);
  const entry = state[owner];
  const previous = entry?.path === root ? entry.files : {};
  const files = [{ file: root, agentId: undefined as string | undefined }];
  files.push(...(await source.subagents(root)));
  const targets = new Map<string, Target>();
  const offsets: TailState[string]['files'] = {};
  let budget = TAIL_BUDGET_BYTES;
  for (const { file, agentId } of files) {
    // A failing subagent file keeps its offset; a failing session transcript is the caller's.
    const read =
      budget > 0
        ? await readNewLines(file, previous[file], budget).catch((e) => {
            if (file === root) throw e;
            return null;
          })
        : null;
    if (!read) {
      if (previous[file]) offsets[file] = previous[file];
      continue;
    }
    budget -= read.bytes;
    offsets[file] = read.state;
    for (const raw of read.lines) {
      const line = source.parse(raw);
      if (!line) continue;
      const id = line.agentId ?? agentId ?? owner;
      const target = targets.get(id) ?? { items: [] };
      target.items.push(...line.items);
      if (line.model) target.model = line.model;
      if (line.contextTokens !== undefined) target.contextTokens = line.contextTokens;
      if (line.contextWindow !== undefined) target.contextWindow = line.contextWindow;
      targets.set(id, target);
    }
  }
  return { root, offsets, targets };
}

type Pass = { provider: TranscriptProvider; owner: string; cwd: string; at: string };

async function tail(state: TailState, transcript: string, { provider, owner, cwd, at }: Pass) {
  const { root, offsets, targets } = await readSession(provider, state, owner, transcript);
  const touchedAt = state[owner]?.touchedAt ?? 0;
  state[owner] = { provider, path: root, cwd, touchedAt, files: offsets };
  return toEvents(provider, owner, cwd, at, targets);
}

/**
 * Full capture for one Claude or Codex hook: reads the session transcript (#238) or rollout
 * (#239). While it can be read, the hook's own prompt, reply and tool items are dropped, since
 * the transcript carries them with ids; notices stay. If it cannot be read the hook items stay (Activity behaviour) and the
 * reason goes on the session as `transcriptError`. Write `events`, then call `commit`: a crash in
 * between re-reads the lines and the API drops items it already stored.
 */
export async function applyTranscriptTail<T extends HookSession>(
  data: T,
  at: string,
  provider: TranscriptProvider = 'claude',
) {
  const source = transcriptSources[provider];
  const none = { data, events: [] as OutboxEvent[], commit: async () => {} };
  if (data.parentId && !source.tailsSubagentHooks) return none;
  const state = await readTailState();
  const owner = data.parentId ?? data.nativeId;
  const cwd = data.parentId ? (state[owner]?.cwd ?? data.path) : data.path;
  try {
    const remembered = state[owner]?.provider === provider ? state[owner].path : undefined;
    const transcript = await source.locate(owner, data.transcriptPath, remembered);
    if (!transcript) return none;
    const events = await tail(state, transcript, { provider, owner, cwd, at });
    state[owner].touchedAt = Date.now();
    const content = data.content?.filter((item) => !transcriptKinds.has(item.kind));
    const next = { ...data, content: content?.length ? content : undefined };
    if (!next.content) delete next.content;
    return { data: next, events, commit: () => writeTailState(state) };
  } catch (e) {
    const reason = String(redact(e instanceof Error ? e.message : String(e))).slice(0, 300);
    return { ...none, data: { ...data, transcriptError: reason } };
  }
}

/**
 * Re-reads sessions touched by a hook in the last minute, for lines written after it; only
 * sessions of `providers` (those still at Full transcript).
 */
export async function followUpTranscripts(
  now = Date.now(),
  providers: TranscriptProvider[] = ['claude', 'codex'],
) {
  const state = await readTailState();
  const at = new Date(now).toISOString();
  const events: OutboxEvent[] = [];
  for (const [owner, entry] of Object.entries(state)) {
    if (now - entry.touchedAt > FOLLOW_UP_MS || !providers.includes(entry.provider)) continue;
    const pass = { provider: entry.provider, owner, cwd: entry.cwd, at };
    // A failing session is skipped here; its next hook records the reason on the session.
    events.push(...(await tail(state, entry.path, pass).catch(() => [])));
  }
  return { events, commit: () => writeTailState(state) };
}
