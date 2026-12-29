import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { externalContentSchema } from '../packages/shared/src';
import { loadTranscript } from '../apps/runner/src/transcript-load';
import type { OutboxEvent } from '../apps/runner/src/transcript-outbox';

let temp: string;
const saved = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };
beforeAll(async () => {
  temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'transcript-load-')));
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'claude');
  process.env.CODEX_HOME = path.join(temp, 'codex');
});
afterAll(async () => {
  for (const [key, value] of [
    ['CLAUDE_CONFIG_DIR', saved.claude],
    ['CODEX_HOME', saved.codex],
  ] as const)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  await fs.rm(temp, { recursive: true, force: true });
});

const user = (uuid: string, text: string) =>
  JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text } }) + '\n';
async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
  return file;
}
const claudeFile = (id: string) => path.join(temp, 'claude', 'projects', '-work-app', id);
async function load(provider: 'claude' | 'codex', nativeId: string, extra = {}, max?: number) {
  const events: OutboxEvent[] = [];
  const queue = async (event: OutboxEvent) => void events.push(event);
  await loadTranscript({ provider, nativeId, path: '/work/app', ...extra }, queue, max);
  return events;
}
const texts = (events: OutboxEvent[], id: string) =>
  events
    .filter((e) => e.data.nativeId === id)
    .flatMap((e) => externalContentSchema.parse(e.data.content ?? []))
    .map((item) => item.text);

describe('loadTranscript (#242)', () => {
  it('reads a Codex session known only from history, in order, and marks the end', async () => {
    const id = '0199a0b1-0000-7000-8000-00000000000b';
    const line = (message: string) =>
      JSON.stringify({
        timestamp: '2026-11-08T10:00:00.000Z',
        type: 'event_msg',
        payload: { type: 'user_message', message },
      }) + '\n';
    const all = Array.from({ length: 45 }, (_, i) => `message ${i}`);
    await write(
      path.join(temp, 'codex', 'sessions', '2026', '11', '08', `rollout-2026-11-08-${id}.jsonl`),
      all.map(line).join(''),
    );
    const events = await load('codex', id);
    expect(texts(events, id)).toEqual(all);
    expect(events.map((e) => e.sequence)).toEqual(events.map((_, i) => i + 1));
    // Only the first event replaces what was stored.
    expect(events.map((e) => e.data.transcriptReset === true)).toEqual([true, false, false, false]);
    expect(events.at(-1)!.data.transcriptLoad).toEqual({ at: events[0].at });
  });

  it('reads a Codex rollout that Codex compressed, prompts of newer versions included', async () => {
    const id = '0199a0b1-0000-7000-8000-00000000000c';
    const rows = [
      {
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: { type: 'UserMessage', id: 'i1', content: [{ type: 'text', text: 'fix it' }] },
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'done' }],
        },
      },
      {
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: { type: 'AgentMessage', id: 'i2', content: [{ type: 'Text', text: 'done' }] },
        },
      },
    ];
    const folder = path.join(temp, 'codex', 'sessions', '2026', '10', '27');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(
      path.join(folder, `rollout-2026-10-27-${id}.jsonl.zst`),
      zlib.zstdCompressSync(rows.map((row) => JSON.stringify(row)).join('\n') + '\n'),
    );
    expect(texts(await load('codex', id), id)).toEqual(['fix it', 'done']);
  });

  it('finds a Claude transcript by session id and reads its subagents', async () => {
    await write(claudeFile('root-1.jsonl'), user('a', 'hello') + user('b', 'again'));
    await write(claudeFile('root-1/subagents/agent-sub1.jsonl'), user('c', 'sub work'));
    const events = await load('claude', 'root-1');
    expect(texts(events, 'root-1')).toEqual(['hello', 'again']);
    expect(texts(events, 'sub1')).toEqual(['sub work']);
    expect(events.find((e) => e.data.nativeId === 'sub1')!.data).toMatchObject({
      parentId: 'root-1',
      transcriptReset: true,
    });
  });

  it('reads only the newest part of a file over the limit, from a whole line', async () => {
    const lines = Array.from({ length: 50 }, (_, i) => user(`u${i}`, `line ${i}`));
    await write(claudeFile('big.jsonl'), lines.join(''));
    const got = texts(await load('claude', 'big', {}, 1000), 'big');
    expect(got.at(-1)).toBe('line 49');
    expect(got.length).toBeGreaterThan(1);
    expect(got.length).toBeLessThan(50);
  });

  it('reports a missing, foreign or empty transcript without replacing stored content', async () => {
    const outside = await write(path.join(temp, 'outside.jsonl'), user('x', 'secret'));
    await write(claudeFile('empty.jsonl'), '{"type":"system"}\n');
    for (const [id, extra, error] of [
      ['missing', {}, /No transcript file/],
      ['../escape', {}, /No transcript file/],
      ['foreign', { transcriptPath: outside }, /outside the Claude projects folder/],
      ['empty', {}, /no messages/],
    ] as const) {
      const events = await load('claude', id, extra);
      expect(events).toHaveLength(1);
      expect(events[0].data.transcriptReset).toBeUndefined();
      expect(events[0].data.transcriptLoad).toMatchObject({ error: expect.stringMatching(error) });
    }
  });
});
