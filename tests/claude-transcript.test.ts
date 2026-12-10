import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { externalContentSchema } from '../packages/shared/src';
import { parseClaudeLine } from '../apps/runner/src/claude-transcript';

const fixture = fs
  .readFileSync(path.resolve('tests/fixtures/claude-transcript.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean);
const parsed = fixture.map(parseClaudeLine);
const items = parsed.flatMap((line) => line?.items ?? []);

describe('parseClaudeLine', () => {
  it('skips summary, snapshot, meta, system, progress and malformed lines without throwing', () => {
    expect(parsed.filter((line) => line === null)).toHaveLength(6);
    expect(parseClaudeLine('')).toBeNull();
    expect(parseClaudeLine('{"type":"user","message":{"content":42}}')).toBeNull();
    expect(parseClaudeLine('{"type":"assistant","message":{"content":[{"text":1}]}}')).toBeNull();
  });

  it('maps prompts, thinking, text, tool calls and results in order with stable keys', () => {
    expect(items.map((i) => [i.kind, i.key])).toEqual([
      ['prompt', 'prompt:p1'],
      ['thinking', 'a1:0'],
      ['assistant', 'a2:0'],
      ['tool_call', 'tool_use:toolu_1'],
      ['tool_result', 'tool_result:toolu_1'],
      ['tool_result', 'tool_result:toolu_2'],
      ['assistant', 'a4:0'],
      ['assistant', 'a5:0'],
      ['assistant', 'a6:0'],
    ]);
    expect(items[0]).toMatchObject({ at: '2026-12-07T10:00:01.000Z' });
    expect(items[0].text).not.toContain('sk-secret-123');
    expect(items[1].text).toBe('Look at auth.ts first.');
    expect(items[3]).toMatchObject({
      toolName: 'Read',
      toolUseId: 'toolu_1',
      text: JSON.stringify({ file_path: '/work/app/auth.ts' }),
    });
    expect(items[4]).toMatchObject({ toolUseId: 'toolu_1', text: 'export const login = () => {}' });
    expect(items[5]).toMatchObject({ text: 'Exit code 1', data: { isError: true } });
    // Every item fits the API's content schema.
    expect(externalContentSchema.safeParse(items.slice(0, 20)).success).toBe(true);
  });

  it('tags usage with the message id and reports the context size of the turn', () => {
    const turn = parsed[4]!;
    expect(turn.model).toBe('claude-opus-4-5');
    expect(turn.contextTokens).toBe(12 + 20000 + 3000);
    expect(turn.items[0]).toMatchObject({
      inputTokens: 12,
      outputTokens: 40,
      data: { messageId: 'msg_1', cacheReadTokens: 20000, cacheCreationTokens: 3000 },
    });
    expect(parsed[6]!.items[0]).toMatchObject({ outputTokens: 90, data: { messageId: 'msg_1' } });
    expect(parsed[14]!.contextTokens).toBe(4 + 23000 + 100);
  });

  it('attaches sidechain lines to their agent, else marks them on the parent', () => {
    expect(parsed[11]).toMatchObject({ agentId: 'agent-x', model: 'claude-haiku-4-5' });
    expect(parsed[12]).toMatchObject({ unattributed: true });
    expect(parsed[12]!.items[0].data).toEqual({ sidechain: true });
    expect(parsed[3]).not.toHaveProperty('agentId');
  });

  it('caps text at 32 KB, keeps a compact summary as a notice and skips empty thinking', () => {
    const long = JSON.stringify({
      type: 'assistant',
      uuid: 'big',
      message: {
        content: [
          { type: 'thinking', thinking: '', signature: 'redacted' },
          { type: 'text', text: 'x'.repeat(40000) },
          { type: 'image', source: {} },
        ],
      },
    });
    const line = parseClaudeLine(long)!;
    expect(line.items).toHaveLength(1);
    expect(line.items[0]).toMatchObject({ kind: 'assistant', key: 'big:1' });
    expect(line.items[0].text!.length).toBe(32 * 1024);
    const compact = parseClaudeLine(
      JSON.stringify({
        type: 'user',
        uuid: 'c1',
        isCompactSummary: true,
        message: { content: 'Summary of earlier work' },
      }),
    );
    expect(compact!.items).toEqual([
      { kind: 'notice', text: 'Summary of earlier work', data: { compact: true }, key: 'c1:0' },
    ]);
  });

  it('drops only a malformed field, not the line', () => {
    const line = parseClaudeLine(
      JSON.stringify({
        type: 'assistant',
        uuid: 'odd',
        timestamp: 'yesterday',
        isSidechain: 'yes',
        message: { id: 7, content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: -3 } },
      }),
    )!;
    expect(line.items).toEqual([{ kind: 'assistant', text: 'hi', key: 'odd:0' }]);
    expect(line.contextTokens).toBeUndefined();
  });
});
