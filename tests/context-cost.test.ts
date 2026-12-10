import { describe, expect, it } from 'vitest';
import { createEventState, emitProviderEvent } from '../apps/runner/src/claude-events';
import type { RunInput } from '../packages/shared/src/index';
import { contextText } from '../apps/web/components/agents/context-cost';

function run(messages: any[]) {
  const events: { type: string; data: any }[] = [];
  const context = { emit: async (type: string, data: any) => void events.push({ type, data }) };
  const state = createEventState();
  const input = { prompt: 'p', path: '/x' } as RunInput;
  return (async () => {
    for (const m of messages) await emitProviderEvent(m, context as any, state, input);
    return events.filter((e) => e.type === 'session' && 'baselineContextTokens' in e.data);
  })();
}
const init = { type: 'system', subtype: 'init', session_id: 's1' };
const reply = (usage: object, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { id: 'm', content: [], usage },
});

describe('measured context cost', () => {
  it('records the first main-loop reply once: input plus cache write plus cache read', async () => {
    const sent = await run([
      init,
      reply({ input_tokens: 5 }, 'sub'),
      reply({ input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 300 }),
      reply({ input_tokens: 99999 }),
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0].data).toMatchObject({ nativeId: 's1', root: true, baselineContextTokens: 2310 });
  });

  it('records nothing when the reply carries no usage', async () => {
    expect(await run([init, { type: 'assistant', message: { content: [] } }])).toHaveLength(0);
  });

  it('formats measured numbers and says nothing before a run reported', () => {
    expect(contextText(undefined)).toBeNull();
    expect(contextText({ baselineContextTokensMedian: 14200, cacheHitRatio: 0.824 } as any)).toBe(
      '14.2k tokens · cache hit 82 %',
    );
    expect(contextText({ baselineContextTokensMedian: 800, cacheHitRatio: null } as any)).toBe(
      '800 tokens',
    );
  });
});
