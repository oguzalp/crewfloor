import { describe, expect, it } from 'vitest';
import {
  conversationHistory,
  conversationMessageSchema,
  conversationPatchSchema,
  HISTORY_MAX_CHARS,
  HISTORY_MAX_TURNS,
} from '../packages/shared/src/index';

const turn = (i: number, size = 1) => ({ prompt: `q${i}`.padEnd(size, '.'), reply: `a${i}` });

describe('conversation history (#122)', () => {
  it('keeps turns in order as user then assistant, and skips a missing reply', () => {
    expect(conversationHistory([turn(1), { prompt: 'q2', reply: null }])).toEqual([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'q2' },
    ]);
    expect(conversationHistory([])).toEqual([]);
  });

  it('keeps the newest 20 turns', () => {
    const turns = Array.from({ length: 25 }, (_, i) => turn(i));
    const history = conversationHistory(turns);
    expect(history).toHaveLength(HISTORY_MAX_TURNS * 2);
    expect(history[0].content).toBe('q5');
    expect(history.at(-1)!.content).toBe('a24');
  });

  it('drops the oldest turns first to stay within 60,000 characters', () => {
    const turns = [turn(1, 30_000), turn(2, 20_000), turn(3, 20_000)];
    const history = conversationHistory(turns);
    expect(history.map((m) => m.content.slice(0, 2))).toEqual(['q2', 'a2', 'q3', 'a3']);
    const size = history.reduce((sum, m) => sum + m.content.length, 0);
    expect(size).toBeLessThanOrEqual(HISTORY_MAX_CHARS);
    // A single turn larger than the bound leaves no history rather than a cut message.
    expect(conversationHistory([turn(1, HISTORY_MAX_CHARS + 1)])).toEqual([]);
  });
});

describe('conversation contracts', () => {
  it('accepts Low, Medium and High or the agent default, and nothing else', () => {
    expect(conversationMessageSchema.parse({ prompt: ' hi ', effort: 'high' })).toEqual({
      prompt: 'hi',
      effort: 'high',
    });
    expect(conversationMessageSchema.parse({ prompt: 'hi', effort: null }).effort).toBeNull();
    expect(() => conversationMessageSchema.parse({ prompt: 'hi', effort: 'max' })).toThrow();
    expect(() => conversationMessageSchema.parse({ prompt: '  ' })).toThrow();
  });

  it('needs something to change', () => {
    expect(() => conversationPatchSchema.parse({})).toThrow('Nothing to change');
    expect(conversationPatchSchema.parse({ archived: true })).toEqual({ archived: true });
  });
});
