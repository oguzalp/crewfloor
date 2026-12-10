import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { externalContentSchema, type ExternalContentItem } from '../packages/shared/src';
import { runnerConfig } from '../apps/runner/src/config';
import {
  readNewLines,
  resolveTranscript,
  TranscriptPathError,
} from '../apps/runner/src/transcript-tail';
import { applyTranscriptTail, followUpTranscripts } from '../apps/runner/src/transcript-events';
import { readTailState } from '../apps/runner/src/transcript-state';

let temp: string;
let projects: string;
let outside: string;
const originalState = runnerConfig.state;
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR;
beforeAll(async () => {
  temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'transcript-tail-')));
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'claude');
  projects = path.join(temp, 'claude', 'projects', '-work-app');
  outside = path.join(temp, 'outside');
  await fs.mkdir(projects, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  runnerConfig.state = path.join(temp, 'state');
});
afterAll(async () => {
  runnerConfig.state = originalState;
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir;
  await fs.rm(temp, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(runnerConfig.state, { recursive: true, force: true });
});

const user = (uuid: string, text: string) =>
  JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text } }) + '\n';
const reply = (uuid: string, text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'assistant',
    uuid,
    message: {
      id: `msg_${uuid}`,
      model: 'claude-opus-4-5',
      content: [{ type: 'text', text }],
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 },
    },
    ...extra,
  }) + '\n';

describe('resolveTranscript', () => {
  it('accepts a regular .jsonl file inside the projects folder, also through a symlink', async () => {
    const file = path.join(projects, 'ok.jsonl');
    await fs.writeFile(file, '');
    expect(await resolveTranscript(file)).toBe(file);
    const link = path.join(projects, 'alias.jsonl');
    await fs.symlink(file, link);
    expect(await resolveTranscript(link)).toBe(file);
  });

  it('rejects files outside, symlink escapes, folders and other names', async () => {
    const secret = path.join(outside, 'secret.jsonl');
    await fs.writeFile(secret, '');
    const escape = path.join(projects, 'escape.jsonl');
    await fs.symlink(secret, escape);
    await fs.mkdir(path.join(projects, 'dir.jsonl'));
    await fs.writeFile(path.join(projects, 'notes.txt'), '');
    for (const file of [
      secret,
      escape,
      path.join(projects, 'dir.jsonl'),
      path.join(projects, 'notes.txt'),
      path.join(projects, '..', '..', '..', 'outside', 'secret.jsonl'),
      'relative.jsonl',
      path.join(projects, 'missing.jsonl'),
    ])
      await expect(resolveTranscript(file), file).rejects.toBeInstanceOf(TranscriptPathError);
  });
});

describe('readNewLines', () => {
  it('reads complete lines only and continues from the offset', async () => {
    const file = path.join(projects, 'offsets.jsonl');
    await fs.writeFile(file, 'one\ntwo\npart');
    const first = await readNewLines(file, undefined, 1000);
    expect(first.lines).toEqual(['one', 'two']);
    expect(first.state.offset).toBe(8);
    expect((await readNewLines(file, first.state, 1000)).lines).toEqual([]);
    await fs.appendFile(file, 'ial\nthree\n');
    const second = await readNewLines(file, first.state, 1000);
    expect(second.lines).toEqual(['partial', 'three']);
  });

  it('restarts from 0 after truncation or when the file is replaced', async () => {
    const file = path.join(projects, 'rotate.jsonl');
    await fs.writeFile(file, 'aaaa\nbbbb\n');
    const read = await readNewLines(file, undefined, 1000);
    await fs.writeFile(file, 'c\n');
    expect((await readNewLines(file, read.state, 1000)).lines).toEqual(['c']);
    const again = await readNewLines(file, undefined, 1000);
    await fs.writeFile(`${file}.new`, 'new1\nnew2\nnew3\n');
    await fs.rename(`${file}.new`, file);
    expect((await readNewLines(file, again.state, 1000)).lines).toEqual(['new1', 'new2', 'new3']);
  });

  it('caps bytes per pass and skips a line longer than the cap', async () => {
    const file = path.join(projects, 'budget.jsonl');
    await fs.writeFile(file, 'aa\nbb\ncc\n' + 'x'.repeat(50) + '\nafter\n');
    const one = await readNewLines(file, undefined, 4, 20);
    expect(one.lines).toEqual(['aa']);
    const two = await readNewLines(file, one.state, 100, 20);
    expect(two.lines).toEqual(['bb', 'cc', 'x'.repeat(50), 'after']);
    const big = await readNewLines(file, two.state, 100, 20);
    expect(big.lines).toEqual([]);
    await fs.writeFile(file, 'y'.repeat(30) + '\nnext\n');
    const skipped = await readNewLines(file, undefined, 20, 20);
    expect(skipped).toMatchObject({ lines: [], state: { offset: 20, skipping: true } });
    const rest = await readNewLines(file, skipped.state, 100, 20);
    expect(rest.lines).toEqual(['next']);
    expect(rest.state.skipping).toBe(false);
  });
});

const hook = (transcriptPath: string, content: ExternalContentItem[]) => ({
  nativeId: 'root',
  path: '/work/app',
  transcriptPath,
  content,
});

describe('applyTranscriptTail', () => {
  it('reads new lines once, drops the hook copies and keeps notices', async () => {
    const file = path.join(projects, 'root.jsonl');
    await fs.writeFile(file, user('u1', 'hello') + reply('a1', 'hi there'));
    const notice: ExternalContentItem = { kind: 'notice', text: 'approve?', toolName: 'Bash' };
    const first = await applyTranscriptTail(
      hook(file, [{ kind: 'prompt', text: 'hello' }, notice]),
      '2026-12-07T10:00:00.000Z',
    );
    expect(first.data.content).toEqual([notice]);
    expect(first.events).toHaveLength(1);
    const event = first.events[0];
    expect(event).toMatchObject({
      type: 'session',
      sourceId: `transcript:${event.id}`,
      data: {
        nativeId: 'root',
        provider: 'claude',
        transcript: true,
        path: '/work/app',
        model: 'claude-opus-4-5',
        contextTokens: 110,
      },
    });
    expect((event.data.content as ExternalContentItem[]).map((i) => i.text)).toEqual([
      'hello',
      'hi there',
    ]);
    await first.commit();
    expect((await readTailState()).root).toMatchObject({ path: file, cwd: '/work/app' });
    const again = await applyTranscriptTail(
      hook(file, [{ kind: 'assistant', text: 'x' }]),
      '2026-12-07T10:00:01.000Z',
    );
    expect(again.events).toEqual([]);
    expect(again.data).not.toHaveProperty('content');
  });

  it('keeps the hook items and records why when the transcript cannot be read', async () => {
    const secret = path.join(outside, 'root.jsonl');
    await fs.writeFile(secret, user('u1', 'private'));
    const prompt: ExternalContentItem = { kind: 'prompt', text: 'hello' };
    const result = await applyTranscriptTail(hook(secret, [prompt]), '2026-12-07T10:00:00.000Z');
    expect(result.events).toEqual([]);
    expect(result.data).toMatchObject({
      content: [prompt],
      transcriptError: 'Transcript is outside the Claude projects folder',
    });
    const none = await applyTranscriptTail(
      { nativeId: 'other', path: '/work/app', content: [prompt] },
      '2026-12-07T10:00:00.000Z',
    );
    expect(none.data).toEqual({ nativeId: 'other', path: '/work/app', content: [prompt] });
  });

  it('files subagent transcripts and sidechain lines under the subagent session', async () => {
    const file = path.join(projects, 'parent.jsonl');
    await fs.writeFile(
      file,
      reply('a1', 'main') + reply('s1', 'side', { isSidechain: true, agentId: 'abc' }),
    );
    await fs.mkdir(path.join(projects, 'parent', 'subagents'), { recursive: true });
    await fs.writeFile(
      path.join(projects, 'parent', 'subagents', 'agent-def.jsonl'),
      reply('s2', 'from file', { isSidechain: true }),
    );
    const { events } = await applyTranscriptTail(
      { nativeId: 'parent', path: '/work/app', transcriptPath: file },
      '2026-12-07T10:00:00.000Z',
    );
    const byId = Object.fromEntries(events.map((e) => [e.data.nativeId, e.data]));
    expect(Object.keys(byId).sort()).toEqual(['abc', 'def', 'parent']);
    expect(byId.abc).toMatchObject({ parentId: 'parent', title: 'Claude Code subagent' });
    expect(byId.def).toMatchObject({ parentId: 'parent', content: [{ text: 'from file' }] });
    expect(byId.parent).not.toHaveProperty('parentId');
  });

  it('splits many items into events the API accepts', async () => {
    const file = path.join(projects, 'many.jsonl');
    const big = 'z'.repeat(30000);
    let text = '';
    for (let i = 0; i < 30; i++) text += user(`u${i}`, i % 10 === 0 ? big : `p${i}`);
    await fs.writeFile(file, text);
    const { events } = await applyTranscriptTail(
      { nativeId: 'many', path: '/work/app', transcriptPath: file },
      '2026-12-07T10:00:00.000Z',
    );
    expect(events.length).toBeGreaterThan(1);
    expect(events.map((e) => e.sequence)).toEqual(events.map((_, i) => i + 1));
    const all = events.flatMap((e) => externalContentSchema.parse(e.data.content));
    expect(all).toHaveLength(30);
    for (const e of events) expect(Buffer.byteLength(JSON.stringify(e.data))).toBeLessThan(120000);
  });
});

describe('followUpTranscripts', () => {
  it('re-reads sessions touched in the last minute for lines written after the hook', async () => {
    const file = path.join(projects, 'later.jsonl');
    await fs.writeFile(file, user('u1', 'go'));
    const first = await applyTranscriptTail(
      { nativeId: 'later', path: '/work/app', transcriptPath: file },
      '2026-12-07T10:00:00.000Z',
    );
    await first.commit();
    await fs.appendFile(file, reply('a1', 'final answer'));
    const follow = await followUpTranscripts();
    expect(follow.events.map((e) => e.data.content)).toEqual([
      [expect.objectContaining({ kind: 'assistant', text: 'final answer' })],
    ]);
    await follow.commit();
    expect((await followUpTranscripts()).events).toEqual([]);
    expect((await followUpTranscripts(Date.now() + 120_000)).events).toEqual([]);
  });
});
