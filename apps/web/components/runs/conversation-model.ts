import { ended } from '../shell/lib/format';
import { decisionLabel, type DecidedApproval } from './decided-approvals';
import { plainText } from './plain-text';
import { finishCall, isTool, startCall, type ToolCall } from './tool-calls';

type Row = Record<string, any>;
export type Item =
  | { type: 'text'; key: string; text: string; itemId?: string }
  | { type: 'tools'; key: string; calls: ToolCall[] }
  | { type: 'notice'; key: string; text: string; detail?: string; tone: 'error' | 'info' };

/** What the platform tools wrote on the agent's behalf; a report has its own section. */
const KIND_LABELS: Record<string, string> = {
  progress: 'Progress',
  comment: 'Commented on the task',
  handoff: 'Handed over',
  review_comment: 'Pull request',
};

/**
 * A run's events (oldest first) as one conversation (#221): what the agent wrote, its tool calls in
 * stretches, and what else a reader needs to know. `cut` says that older events are not loaded, so
 * results without their call and earlier decisions are left out instead of shown without context.
 */
export function conversationItems(
  run: Row,
  events: Row[],
  approvals: DecidedApproval[] = [],
  cut = false,
): Item[] {
  const items: Item[] = [];
  const calls = new Map<string, ToolCall>();
  const over = ended(run.status);

  const addText = (e: Row) => {
    const { text, itemId, delta } = e.data;
    if (!text) return;
    const last = items.at(-1);
    if (last?.type === 'text' && last.itemId === itemId) {
      last.text += delta === false ? `\n\n${text}` : text;
    } else items.push({ type: 'text', key: e.id, text, itemId });
  };
  const addMessage = (e: Row) => {
    const { kind, parentToolUseId, text } = e.data;
    if (kind === 'report') return;
    if (kind) {
      const label = KIND_LABELS[kind] ?? 'Message';
      items.push({
        type: 'notice',
        key: e.id,
        tone: 'info',
        text: `${label}: ${text ?? e.data.message ?? ''}`,
      });
    } else if (parentToolUseId) {
      const parent = calls.get(parentToolUseId);
      if (parent) parent.notes += text ?? '';
    } else addText(e);
  };
  const addTool = (e: Row) => {
    const { data, at } = e;
    if (!isTool(data)) return;
    const known = data.id ? calls.get(data.id) : undefined;
    if (data.phase === 'started' || (!known && (data.name || data.type))) {
      if (known) return;
      const call = startCall(data, data.id ?? e.id, at);
      calls.set(call.id, call);
      const last = items.at(-1);
      if (last?.type === 'tools') last.calls.push(call);
      else items.push({ type: 'tools', key: e.id, calls: [call] });
      if (data.phase !== 'started') finishCall(call, data, at);
      return;
    }
    // A result over the size limit loses its id; it belongs to the call that is still open.
    const open = known ?? (data.truncated ? openCall(calls) : undefined);
    if (open) finishCall(open, data, at);
  };

  const decisions = [...approvals].filter((a) => a.resolvedAt);
  if (cut) {
    const from = events[0]?.at ?? '';
    while (decisions.length && decisions[0].resolvedAt! < from) decisions.shift();
  }
  const addDecisions = (until?: string) => {
    while (decisions.length && (!until || decisions[0].resolvedAt! < until)) {
      const a = decisions.shift()!;
      const text = `${decisionLabel(a)} · ${a.title}`;
      items.push({ type: 'notice', key: a.id, tone: 'info', text });
    }
  };

  for (const e of events) {
    addDecisions(e.at);
    if (e.type === 'message') addMessage(e);
    else if (e.type === 'tool') addTool(e);
    else if (e.type === 'error')
      items.push({
        type: 'notice',
        key: e.id,
        tone: 'error',
        text: e.data.message || plainText(e.data) || 'The provider reported an error.',
      });
    else if (e.type === 'status' && e.data.setupOutput !== undefined)
      items.push({
        type: 'notice',
        key: e.id,
        tone: 'info',
        text: `Setup finished: ${e.data.setup}`,
        detail: e.data.setupOutput,
      });
  }
  addDecisions();
  if (over) for (const c of calls.values()) if (c.state === 'running') c.state = 'unknown';
  // #20: the answer outlives the events, which are removed after their retention time.
  if (over && run.reply && !answerText(items))
    items.push({ type: 'text', key: 'reply', text: run.reply });
  return items;
}

/** What the agent wrote after its last tool call: its answer, as Markdown. Empty when none. */
export function answerText(items: Item[]) {
  const tools = items.map((i) => i.type).lastIndexOf('tools');
  return items
    .slice(tools + 1)
    .flatMap((i) => (i.type === 'text' ? [i.text.trim()] : []))
    .filter(Boolean)
    .join('\n\n');
}

const openCall = (calls: Map<string, ToolCall>) =>
  [...calls.values()].filter((c) => c.state === 'running').at(-1);

/** The call a live run is in, for its spinner line. */
export function currentCall(items: Item[]) {
  const last = items.filter((i) => i.type !== 'notice').at(-1);
  return last?.type === 'tools'
    ? last.calls.filter((c) => c.state === 'running').at(-1)
    : undefined;
}

/**
 * Adds a poll's events to those already loaded, so nothing falls out while a long run goes on.
 * When the poll shares no event with them, some were missed: it starts over from the new page.
 */
export function mergeEvents(
  loaded: { events: Row[]; hasOlder: boolean },
  page: { events: Row[]; hasOlder: boolean },
) {
  const last = loaded.events.at(-1)?.cursor;
  const first = page.events[0]?.cursor;
  if (last === undefined || first === undefined || (page.hasOlder && first > last))
    return { events: page.events, hasOlder: page.hasOlder };
  return {
    events: [...loaded.events.filter((e) => e.cursor < first), ...page.events],
    hasOlder: loaded.hasOlder,
  };
}

const PULL_REQUEST = /https?:\/\/[^\s()<>"'\]]+\/(?:pull|merge_requests|pull-requests)\/\d+/;
/** A pull request the agent names in its report or answer. */
export function pullRequest(run: Row): string | null {
  const texts = [...(run.report?.artifacts ?? []), run.report?.summary, run.reply];
  for (const t of texts) {
    const found = typeof t === 'string' && t.match(PULL_REQUEST);
    if (found) return found[0];
  }
  return null;
}
