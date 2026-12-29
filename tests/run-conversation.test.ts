import { describe, expect, it } from 'vitest';
import {
  answerText,
  conversationItems,
  currentCall,
  mergeEvents,
  pullRequest,
  type Item,
} from '../apps/web/components/runs/conversation-model';
import { plainJson, plainText } from '../apps/web/components/runs/plain-text';
import { doingLabel, groupLabel, shortTarget } from '../apps/web/components/runs/tool-labels';

let n = 0;
const at = (s: number) => new Date(Date.UTC(2026, 11, 28, 12, 0, s)).toISOString();
const ev = (type: string, data: Record<string, any>, s = ++n) => ({
  id: `e${++n}`,
  cursor: n,
  type,
  data,
  at: at(s),
});
const started = (id: string, name: string, input = {}) =>
  ev('tool', { phase: 'started', id, name, input });
const result = (id: string, text: unknown, isError = false) =>
  ev('tool', { phase: 'completed', id, result: text, isError });
const text = (t: string, extra = {}) => ev('message', { text: t, delta: true, ...extra });
const live = { status: 'running' };
const done = { status: 'completed' };
const tools = (items: Item[]) => items.flatMap((i) => (i.type === 'tools' ? i.calls : []));

describe('run conversation (#221)', () => {
  it('takes what follows the last tool call as the answer', () => {
    const items = conversationItems(done, [
      text('Looking.'),
      started('1', 'Read', { file_path: '/w/a.ts' }),
      result('1', 'x'),
      text('## Done\n', { itemId: 'a' }),
      text('- one', { itemId: 'b' }),
    ]);
    expect(answerText(items)).toBe('## Done\n\n- one');
    expect(answerText(items.slice(0, 2))).toBe('');
  });

  it('joins streamed text and folds a stretch of Claude tools into one line', () => {
    const items = conversationItems(done, [
      text('I will '),
      text('look.'),
      started('1', 'Grep', { pattern: 'login', path: 'src' }),
      started('2', 'Read', { file_path: '/w/a.ts' }),
      result('1', 'src/a.ts:1'),
      result('2', [{ type: 'text', text: 'const a = 1' }]),
      started('3', 'Bash', { command: 'pnpm test' }),
      result('3', '2 passed'),
      text('Done.'),
    ]);
    expect(items.map((i) => i.type)).toEqual(['text', 'tools', 'text']);
    expect(items[0]).toMatchObject({ text: 'I will look.' });
    const calls = tools(items);
    expect(calls.map((c) => [c.kind, c.target, c.output, c.state])).toEqual([
      ['search', 'login in src', 'src/a.ts:1', 'done'],
      ['read', '/w/a.ts', 'const a = 1', 'done'],
      ['command', 'pnpm test', '2 passed', 'done'],
    ]);
    expect(groupLabel(calls)).toBe('Searched the code, read 1 file and ran 1 command');
  });

  it('marks a failed command and a call that never ended', () => {
    const events = [
      started('1', 'Bash', { command: 'pnpm test' }),
      result('1', 'Exit code 1', true),
      started('2', 'Bash', { command: 'sleep 9' }),
    ];
    const calls = tools(conversationItems({ status: 'interrupted' }, events));
    expect(calls.map((c) => c.state)).toEqual(['failed', 'unknown']);
    expect(groupLabel(calls)).toBe('Ran 2 commands (1 failed)');
    const running = conversationItems(live, events);
    expect(doingLabel(currentCall(running)!)).toBe('Running sleep 9…');
  });

  it('reads Codex items and leaves out those that are the conversation itself', () => {
    const command = { type: 'commandExecution', id: 'c', command: 'ls' };
    const items = conversationItems(done, [
      ev('tool', { phase: 'completed', type: 'reasoning', id: 'r' }),
      ev('tool', { phase: 'started', ...command }),
      ev('tool', { phase: 'completed', ...command, aggregatedOutput: 'no', exitCode: 2 }),
      ev('tool', {
        phase: 'completed',
        type: 'fileChange',
        id: 'f',
        status: 'completed',
        changes: [
          { path: 'a.ts', diff: '+a' },
          { path: 'b.ts', diff: '+b' },
        ],
      }),
    ]);
    const calls = tools(items);
    expect(calls.map((c) => [c.kind, c.target, c.state])).toEqual([
      ['command', 'ls', 'failed'],
      ['edit', 'a.ts, b.ts', 'done'],
    ]);
    expect(calls[0].output).toBe('no');
    expect(groupLabel([calls[1]])).toBe('Edited 2 files');
  });

  it('reads ACP and OpenRouter calls, and an unknown tool without JSON', () => {
    const calls = tools(
      conversationItems(done, [
        ev('tool', {
          phase: 'completed',
          id: 'x',
          name: 'npm test',
          title: 'npm test',
          kind: 'execute',
          status: 'failed',
          output: { output: 'boom', metadata: { exit: 1 } },
        }),
        started('y', 'mcp__linear__create_issue', { title: 'Fix', labels: ['bug'] }),
        result('y', '{"id":"ALP-1","url":"https://x"}'),
      ]),
    );
    expect(calls[0]).toMatchObject({ kind: 'command', state: 'failed', output: 'boom' });
    expect(calls[1]).toMatchObject({
      target: 'linear: create issue',
      output: 'id: ALP-1\nurl: https://x',
    });
    expect(calls[1].preview!.body).toBe('title: Fix\nlabels: bug');
  });

  it('keeps a subagent out of the main text and a too large result with its call', () => {
    const items = conversationItems(live, [
      started('t', 'Task', { description: 'Review it', prompt: 'Look' }),
      text('Subagent words', { parentToolUseId: 't' }),
      ev('tool', { truncated: true, preview: '{"phase"' }),
    ]);
    expect(items).toHaveLength(1);
    expect(tools(items)[0]).toMatchObject({
      target: 'Review it',
      notes: 'Subagent words',
      state: 'done',
      output: 'The output was too large to keep.',
    });
  });

  it('puts a decision where it was made and drops it while its part is not loaded', () => {
    const approval = {
      id: 'a',
      decision: 'allow',
      resolvedAt: at(5),
      decidedBy: 'oguz',
      recorded: true,
      title: 'Bash: git push',
    };
    const events = [ev('message', { text: 'One' }, 4), ev('message', { text: 'Two' }, 6)];
    expect(conversationItems(done, events, [approval]).map((i) => i.type)).toEqual([
      'text',
      'notice',
      'text',
    ]);
    expect(conversationItems(done, events.slice(1), [approval], true)).toHaveLength(1);
  });

  it('adds the stored answer only when the events no longer hold it', () => {
    const run = { status: 'completed', reply: 'All done.' };
    expect(conversationItems(run, [])).toMatchObject([{ type: 'text', text: 'All done.' }]);
    expect(conversationItems(run, [text('All '), text('done.')])).toHaveLength(1);
  });

  it('merges polls by cursor and starts over after a gap', () => {
    const e = (cursor: number) => ({ cursor });
    const loaded = { events: [e(1), e(2), e(3)], hasOlder: false };
    expect(mergeEvents(loaded, { events: [e(3), e(4)], hasOlder: true })).toEqual({
      events: [e(1), e(2), e(3), e(4)],
      hasOlder: false,
    });
    expect(mergeEvents(loaded, { events: [e(9)], hasOlder: true })).toEqual({
      events: [e(9)],
      hasOlder: true,
    });
  });

  it('finds a pull request, shortens paths and reads nested values', () => {
    expect(pullRequest({ reply: 'See https://github.com/o/r/pull/12.' })).toBe(
      'https://github.com/o/r/pull/12',
    );
    expect(pullRequest({ reply: 'No link' })).toBeNull();
    expect(shortTarget('cat /w/r/a.ts', '/w/r')).toBe('cat a.ts');
    expect(plainText({ a: { b: 1, c: 2 }, d: null })).toBe('a:\n  b: 1\n  c: 2');
    expect(plainJson('[not json')).toBe('[not json');
  });
});
