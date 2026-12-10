import { randomUUID } from 'node:crypto';
import { boundEventData, type ExternalContentItem } from '@crewfloor/shared';
import { transcriptSources, type TranscriptProvider } from './transcript-sources.js';

export type OutboxEvent = {
  id: string;
  runId: null;
  sourceId: string;
  sequence: number;
  type: 'session';
  at: string;
  data: Record<string, unknown>;
};
/** What one pass read for one session: items and the latest model and context figures. */
export type Target = {
  items: ExternalContentItem[];
  model?: string;
  contextTokens?: number;
  contextWindow?: number;
};

// Ten outbox events go in one request under the API's 2 MB limit; 20 items is the schema cap.
const CHUNK_BYTES = 90_000;
const CHUNK_ITEMS = 20;

function chunks(items: ExternalContentItem[]) {
  const out: ExternalContentItem[][] = [];
  let bytes = 0;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item));
    const last = out[out.length - 1];
    if (!last || last.length >= CHUNK_ITEMS || bytes + size > CHUNK_BYTES) {
      out.push([item]);
      bytes = size;
    } else {
      last.push(item);
      bytes += size;
    }
  }
  return out;
}

const figures = (target: Target) => ({
  ...(target.model ? { model: target.model } : {}),
  ...(target.contextTokens !== undefined ? { contextTokens: target.contextTokens } : {}),
  ...(target.contextWindow !== undefined ? { contextWindow: target.contextWindow } : {}),
});

/** Content-only session events for what a pass read, split to fit the API's limits. */
export function toEvents(
  provider: TranscriptProvider,
  owner: string,
  cwd: string,
  at: string,
  targets: Map<string, Target>,
) {
  const { title } = transcriptSources[provider];
  const events: OutboxEvent[] = [];
  for (const [nativeId, target] of targets) {
    const parts = chunks(target.items);
    const last = figures(target);
    if (!parts.length && !Object.keys(last).length) continue;
    if (!parts.length) parts.push([]);
    parts.forEach((content, i) => {
      const id = randomUUID();
      const data = {
        nativeId,
        provider,
        ...(nativeId !== owner ? { parentId: owner } : {}),
        title: `${title} ${nativeId === owner ? 'session' : 'subagent'}`,
        path: cwd,
        status: 'unknown',
        evidence: 'hook',
        // Content only: the API stores the items and never changes status or last seen.
        transcript: true,
        content,
        ...(i === parts.length - 1 ? last : {}),
      };
      // Each event has its own source, so the order inside a pass rides on `sequence`.
      events.push({
        id,
        runId: null,
        sourceId: `transcript:${id}`,
        sequence: events.length + 1,
        type: 'session',
        at,
        data: boundEventData('session', data),
      });
    });
  }
  return events;
}
