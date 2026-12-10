import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ExternalContentItem } from '../packages/shared/src';
import { runnerConfig } from '../apps/runner/src/config';
import { hookContent } from '../apps/runner/src/hook-content';
import { TranscriptPathError } from '../apps/runner/src/transcript-tail';
import {
  codexSessionsRoot,
  findCodexRollout,
  resolveRollout,
} from '../apps/runner/src/codex-rollout-path';
import { applyTranscriptTail, followUpTranscripts } from '../apps/runner/src/transcript-events';
import { readTailState } from '../apps/runner/src/transcript-state';

const id = '0199a0b1-0000-7000-8000-00000000000a';
let temp: string;
let sessions: string;
let outside: string;
const originalState = runnerConfig.state;
const originalHome = process.env.CODEX_HOME;
beforeAll(async () => {
  temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'codex-tail-')));
  process.env.CODEX_HOME = path.join(temp, 'codex');
  sessions = path.join(temp, 'codex', 'sessions');
  outside = path.join(temp, 'outside');
  await fs.mkdir(outside, { recursive: true });
  runnerConfig.state = path.join(temp, 'state');
});
afterAll(async () => {
  runnerConfig.state = originalState;
  if (originalHome === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = originalHome;
  await fs.rm(temp, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(runnerConfig.state, { recursive: true, force: true });
  await fs.rm(sessions, { recursive: true, force: true });
});

const line = (type: string, payload: Record<string, unknown>) =>
  JSON.stringify({ timestamp: '2026-12-08T10:00:00.000Z', type, payload }) + '\n';
const prompt = (text: string) => line('event_msg', { type: 'user_message', message: text });
const call = (callId: string) =>
  line('response_item', {
    type: 'function_call',
    name: 'shell',
    arguments: JSON.stringify({ command: ['bash', '-lc', 'ls'] }),
    call_id: callId,
  });
const usage = line('event_msg', {
  type: 'token_count',
  info: {
    total_token_usage: {
      input_tokens: 900,
      cached_input_tokens: 0,
      output_tokens: 9,
      total_tokens: 909,
    },
    last_token_usage: {
      input_tokens: 900,
      cached_input_tokens: 600,
      output_tokens: 9,
      total_tokens: 909,
    },
    model_context_window: 258400,
  },
});

async function rollout(day: string, session = id, text = '') {
  const dir = path.join(sessions, ...day.split('/'));
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `rollout-${day.replaceAll('/', '-')}T10-00-00-${session}.jsonl`);
  await fs.writeFile(file, text);
  return file;
}

describe('Codex rollout discovery', () => {
  it('lives under $CODEX_HOME/sessions and finds the newest day folder first', async () => {
    expect(codexSessionsRoot()).toBe(sessions);
    await rollout('2026/11/30');
    const newest = await rollout('2026/12/08');
    await rollout('2026/12/07', 'other-session');
    expect(await findCodexRollout(id)).toBe(newest);
    expect(await findCodexRollout('missing')).toBeNull();
    expect(await findCodexRollout('../escape')).toBeNull();
  });

  it('accepts only this session rollout inside the sessions folder', async () => {
    const file = await rollout('2026/12/08');
    expect(await resolveRollout(file, id)).toBe(file);
    const other = await rollout('2026/12/08', 'other-session');
    const secret = path.join(outside, `rollout-x-${id}.jsonl`);
    await fs.writeFile(secret, '');
    const escape = path.join(path.dirname(file), `rollout-link-${id}.jsonl`);
    await fs.symlink(secret, escape);
    for (const bad of [other, secret, escape, 'relative.jsonl'])
      await expect(resolveRollout(bad, id), bad).rejects.toBeInstanceOf(TranscriptPathError);
  });
});

const hook = (extra: Record<string, unknown> = {}, content: ExternalContentItem[] = []) => ({
  nativeId: id,
  path: '/work/app',
  content,
  ...extra,
});

describe('applyTranscriptTail for Codex', () => {
  it('finds the rollout, drops hook copies with the same keys and reports usage', async () => {
    await rollout('2026/12/08', id, prompt('list files') + call('call_1') + usage);
    const hookItem = hookContent('pretooluse', {
      tool_name: 'Bash',
      tool_use_id: 'call_1',
      tool_input: { command: 'ls' },
    }).content!;
    const notice: ExternalContentItem = { kind: 'notice', text: 'approve?' };
    const result = await applyTranscriptTail(
      hook({}, [...hookItem, notice]),
      '2026-12-08T10:00:01.000Z',
      'codex',
    );
    expect(result.data.content).toEqual([notice]);
    expect(result.events).toHaveLength(1);
    const data = result.events[0].data;
    expect(data).toMatchObject({
      provider: 'codex',
      title: 'Codex session',
      nativeId: id,
      transcript: true,
      contextTokens: 900,
      contextWindow: 258400,
    });
    const keys = (data.content as ExternalContentItem[]).map((i) => i.key);
    // The hook's tool item and the rollout's share a key, so the API stores the call once.
    expect(keys).toContain(hookItem[0].key);
    expect(keys).toContain('usage:909:900:9');
    await result.commit();
    expect((await readTailState())[id]).toMatchObject({ provider: 'codex', cwd: '/work/app' });
  });

  it('ignores a hook path of another session and records why a rollout cannot be read', async () => {
    const own = await rollout('2026/12/08', id, prompt('mine'));
    const other = await rollout('2026/12/08', 'other-session', prompt('not mine'));
    const result = await applyTranscriptTail(
      hook({ transcriptPath: other }),
      '2026-12-08T10:00:01.000Z',
      'codex',
    );
    expect(result.events[0].data.content).toEqual([expect.objectContaining({ text: 'mine' })]);
    expect((await readTailState())[id]).toBeUndefined();
    await result.commit();
    expect((await readTailState())[id].path).toBe(own);

    await fs.rm(runnerConfig.state, { recursive: true, force: true });
    const secret = path.join(outside, `rollout-x-${id}.jsonl`);
    await fs.writeFile(secret, prompt('private'));
    const item: ExternalContentItem = { kind: 'prompt', text: 'hello' };
    const refused = await applyTranscriptTail(
      hook({ transcriptPath: secret }, [item]),
      '2026-12-08T10:00:01.000Z',
      'codex',
    );
    expect(refused.events).toEqual([]);
    expect(refused.data).toMatchObject({
      content: [item],
      transcriptError: 'Transcript is outside the Codex sessions folder',
    });
  });

  it('leaves subagent hooks and sessions without a rollout on hook content', async () => {
    await rollout('2026/12/08', id, prompt('parent'));
    const item: ExternalContentItem = { kind: 'assistant', text: 'sub done' };
    const sub = { nativeId: 'agent-1', parentId: id, path: '/work/app', content: [item] };
    expect((await applyTranscriptTail(sub, '2026-12-08T10:00:01.000Z', 'codex')).data).toBe(sub);
    const none = await applyTranscriptTail(
      { nativeId: 'no-rollout', path: '/work/app', content: [item] },
      '2026-12-08T10:00:01.000Z',
      'codex',
    );
    expect(none).toMatchObject({ events: [], data: { content: [item] } });
    expect(none.data).not.toHaveProperty('transcriptError');
  });

  it('follows up only for providers still at Full transcript', async () => {
    const file = await rollout('2026/12/08', id, prompt('go'));
    await (await applyTranscriptTail(hook(), '2026-12-08T10:00:01.000Z', 'codex')).commit();
    await fs.appendFile(
      file,
      line('response_item', {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'done' }],
      }),
    );
    expect((await followUpTranscripts(Date.now(), ['claude'])).events).toEqual([]);
    const follow = await followUpTranscripts(Date.now(), ['codex']);
    expect(follow.events.map((e) => e.data.content)).toEqual([
      [expect.objectContaining({ kind: 'assistant', text: 'done' })],
    ]);
  });
});
