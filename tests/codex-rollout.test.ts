import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { externalContentSchema } from '../packages/shared/src';
import { parseCodexLine } from '../apps/runner/src/codex-rollout';

const fixture = fs
  .readFileSync(path.resolve('tests/fixtures/codex-rollout.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean);
const parsed = fixture.map(parseCodexLine);
const items = parsed.flatMap((line) => line?.items ?? []);

describe('parseCodexLine', () => {
  it('skips meta, injected user context, duplicate events, unknown and malformed lines', () => {
    expect(parsed.map((line, i) => (line === null ? i : -1)).filter((i) => i >= 0)).toEqual([
      0, 1, 3, 5, 7, 17, 19, 21, 22, 23,
    ]);
    expect(parseCodexLine('')).toBeNull();
    expect(parseCodexLine('{"type":"response_item"}')).toBeNull();
    expect(parseCodexLine('{"type":"response_item","payload":{"type":"function_call"}}')).toEqual({
      items: [expect.objectContaining({ kind: 'tool_call', toolName: 'tool' })],
    });
    expect(
      parseCodexLine('{"type":"response_item","payload":{"type":"function_call_output"}}'),
    ).toBeNull();
  });

  it('maps prompts, reasoning, tool calls, results and replies in order with stable keys', () => {
    expect(items.map((i) => [i.kind, i.key?.replace(/^line:\w+$/, 'line')])).toEqual([
      ['prompt', 'line'],
      ['thinking', 'line'],
      ['tool_call', 'tool_use:call_1'],
      ['notice', 'usage:12300:12000:300'],
      ['notice', 'usage:12300:12000:300'],
      ['tool_result', 'tool_result:call_1'],
      ['tool_call', 'tool_use:call_2'],
      ['tool_result', 'tool_result:call_2'],
      ['tool_call', 'tool_use:call_3'],
      ['tool_result', 'tool_result:call_3'],
      ['assistant', 'line'],
      ['notice', 'usage:25420:25000:420'],
      ['notice', 'line'],
    ]);
    expect(items[0]).toMatchObject({ at: '2026-12-08T10:00:02.000Z' });
    expect(items[0].text).toContain('Fix the login bug');
    expect(items[0].text).not.toContain('sk-ant-secret-123456789012345678901234');
    expect(items[1].text).toBe('**Inspecting auth**\n\nLook at auth.ts first.');
    expect(items[2]).toMatchObject({ toolName: 'shell', toolUseId: 'call_1' });
    expect(JSON.parse(items[2].text!)).toMatchObject({ command: ['bash', '-lc', 'cat auth.ts'] });
    expect(items[6]).toMatchObject({ toolName: 'apply_patch', toolUseId: 'call_2' });
    expect(items[6].text).toContain('+export const login = () => true');
    expect(items[8]).toMatchObject({ toolName: 'local_shell', toolUseId: 'call_3' });
    expect(items[9]).toMatchObject({ text: '1 failed' });
    expect(items[10]).toMatchObject({ kind: 'assistant', text: 'Fixed `login` in auth.ts.' });
    expect(items[12]).toMatchObject({ data: { compact: true }, text: expect.any(String) });
    // Every item fits the API's content schema, and the line keys are stable across re-reads.
    expect(externalContentSchema.safeParse(items).success).toBe(true);
    expect(fixture.map(parseCodexLine)).toEqual(parsed);
  });

  it('reports the last call as usage with cached input as cache reads, and the context size', () => {
    const first = parsed[9]!;
    expect(first.items[0]).toMatchObject({
      inputTokens: 4000,
      outputTokens: 300,
      data: { usage: true, messageId: 'usage:12300:12000:300', cacheReadTokens: 8000 },
    });
    expect(first).toMatchObject({ contextTokens: 12000, contextWindow: 258400 });
    expect(parsed[18]!.items[0]).toMatchObject({ inputTokens: 2000, outputTokens: 120 });
    expect(parsed[18]!.contextTokens).toBe(13000);
  });

  it('takes the model from the turn context and marks failed tool output', () => {
    expect(parsed[2]).toEqual({ items: [], model: 'gpt-5.1-codex' });
    const failed = parseCodexLine(
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c9', output: { success: false } },
      }),
    );
    expect(failed?.items[0]).toMatchObject({ toolUseId: 'c9', data: { isError: true } });
    const big = parseCodexLine(
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'x'.repeat(40000) }],
        },
      }),
    );
    expect(Buffer.byteLength(big!.items[0].text!)).toBeLessThanOrEqual(32 * 1024);
  });
});
