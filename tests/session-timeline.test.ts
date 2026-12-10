import { describe, it, expect } from 'vitest';
import type { ExternalSessionEvent } from '@crewfloor/shared';
import {
  buildTimeline,
  contextText,
  contextTokens,
  sessionHref,
  sessionStatus,
  usageText,
} from '../apps/web/components/sessions/session-timeline-model';
import { resultText, toolPreview, toolSummary } from '../apps/web/components/sessions/tool-preview';

let seq = 0;
function ev(kind: ExternalSessionEvent['kind'], extra: Partial<ExternalSessionEvent> = {}) {
  seq += 1;
  return {
    id: `e${seq}`,
    seq,
    at: '2026-12-07T10:00:00.000Z',
    kind,
    toolName: null,
    toolUseId: null,
    text: 'body',
    data: {},
    inputTokens: null,
    outputTokens: null,
    ...extra,
  } satisfies ExternalSessionEvent;
}

describe('buildTimeline', () => {
  it('keeps each kind in order and pairs a result with its call by tool_use_id', () => {
    const items = buildTimeline([
      ev('prompt'),
      ev('thinking'),
      ev('tool_call', { toolName: 'Bash', toolUseId: 'a' }),
      ev('tool_call', { toolName: 'Read', toolUseId: 'b' }),
      ev('tool_result', { toolName: 'Read', toolUseId: 'b', text: 'file' }),
      ev('tool_result', { toolName: 'Bash', toolUseId: 'a', text: 'ok' }),
      ev('notice', { toolName: 'Bash' }),
      ev('assistant'),
    ]);
    expect(items.map((i) => i.type)).toEqual([
      'prompt',
      'thinking',
      'tool',
      'tool',
      'notice',
      'assistant',
    ]);
    const [bash, read] = items.filter((i) => i.type === 'tool');
    expect(bash).toMatchObject({
      toolName: 'Bash',
      call: { toolUseId: 'a' },
      result: { text: 'ok' },
    });
    expect(read).toMatchObject({ toolName: 'Read', result: { text: 'file' } });
  });

  it('shows a result without a matching call, and a call without an id, on their own', () => {
    const items = buildTimeline([
      ev('tool_call', { toolName: 'Grep' }),
      ev('tool_result', { toolName: 'Grep' }),
      ev('tool_result', { toolUseId: 'missing' }),
    ]);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ type: 'tool', toolName: 'Grep' });
    expect(items[0]).not.toHaveProperty('result');
    expect(items[1]).toMatchObject({ type: 'tool' });
    expect(items[1]).not.toHaveProperty('call');
    expect(items[2]).toMatchObject({ type: 'tool', toolName: 'Tool' });
  });

  it('folds a run of trimmed events into one marker', () => {
    const trimmed = { text: null, data: { trimmed: true } };
    const items = buildTimeline([
      ev('prompt', trimmed),
      ev('tool_call', { ...trimmed, toolUseId: 'x' }),
      ev('tool_result', { toolUseId: 'x', text: 'kept' }),
      ev('assistant', trimmed),
    ]);
    expect(items.map((i) => i.type)).toEqual(['trimmed', 'tool', 'trimmed']);
    expect(items[0]).toMatchObject({ count: 2 });
    expect(items[1]).toMatchObject({ result: { text: 'kept' } });
    expect(items[1]).not.toHaveProperty('call');
  });
});

describe('usage in the header', () => {
  it('shows server totals with cache parts only when reported', () => {
    expect(usageText({ input: 0, output: 0, cacheRead: 0, cacheCreation: 0 })).toBe('0 in · 0 out');
    expect(usageText({ input: 1200, output: 30, cacheRead: 5000, cacheCreation: 7 })).toBe(
      '1,200 in · 30 out · 5,000 cache read · 7 cache write',
    );
  });

  it('reads the context size from the session and ignores anything else', () => {
    const row = (data: Record<string, unknown>) => ({ data }) as never;
    expect(contextTokens(row({ contextTokens: 41000 }))).toBe(41000);
    expect(contextTokens(row({ contextTokens: '41000' }))).toBeNull();
    expect(contextTokens(row({ contextTokens: -1 }))).toBeNull();
    expect(contextTokens(row({}))).toBeNull();
  });

  it('adds the context window when Codex reports one', () => {
    const row = (data: Record<string, unknown>) => ({ data }) as never;
    expect(contextText(row({ contextTokens: 12000, contextWindow: 258400 }))).toBe(
      '12,000 of 258,400 tokens',
    );
    expect(contextText(row({ contextTokens: 12000, contextWindow: 'big' }))).toBe('12,000 tokens');
    expect(contextText(row({ contextWindow: 258400 }))).toBeNull();
  });

  it('keeps Codex token reports out of the timeline', () => {
    const items = buildTimeline([
      ev('notice', { text: null, data: { usage: true }, inputTokens: 5 }),
      ev('assistant'),
    ]);
    expect(items.map((i) => i.type)).toEqual(['assistant']);
  });
});

describe('Codex tool previews', () => {
  it('shows shell calls as their command and apply_patch as a diff', () => {
    const argv = JSON.stringify({ command: ['bash', '-lc', 'cat a.ts'], workdir: '/w' });
    expect(toolPreview('shell', argv)).toEqual({
      kind: 'command',
      title: 'shell',
      body: 'cat a.ts',
      cwd: '/w',
    });
    expect(toolPreview('local_shell', JSON.stringify({ command: ['pnpm', 'test'] })).body).toBe(
      'pnpm test',
    );
    expect(toolPreview('exec_command', JSON.stringify({ cmd: 'ls -la' })).body).toBe('ls -la');
    expect(toolPreview('Bash', JSON.stringify({ command: ['git', 'status'] })).body).toBe(
      'git status',
    );
    const patch = '*** Begin Patch\n*** Update File: a.ts\n@@\n-old\n+new\n*** End Patch';
    for (const text of [
      patch,
      JSON.stringify({ input: patch }),
      JSON.stringify({ command: patch }),
    ])
      expect(toolPreview('apply_patch', text)).toEqual({
        kind: 'diff',
        title: 'a.ts',
        body: patch,
      });
    expect(toolSummary(toolPreview('apply_patch', patch))).toBe('a.ts');
  });
});

describe('toolPreview', () => {
  it('reads Bash as a command and Edit and MultiEdit as diffs', () => {
    const bash = toolPreview('Bash', JSON.stringify({ command: 'pnpm test\necho done' }));
    expect(bash).toMatchObject({ kind: 'command', body: 'pnpm test\necho done' });
    expect(toolSummary(bash)).toBe('pnpm test');
    const edit = toolPreview(
      'Edit',
      JSON.stringify({ file_path: '/a.ts', old_string: 'x', new_string: 'y' }),
    );
    expect(edit).toMatchObject({ kind: 'diff', title: '/a.ts', body: '-x\n+y' });
    const multi = toolPreview(
      'MultiEdit',
      JSON.stringify({
        file_path: '/b.ts',
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: 'c', new_string: 'd' },
        ],
      }),
    );
    expect(multi).toEqual({ kind: 'diff', title: '/b.ts', body: '-a\n+b\n-c\n+d' });
  });

  it('shows Read and Write by path, other tools as JSON and unreadable input as text', () => {
    expect(toolPreview('Read', JSON.stringify({ file_path: '/c.md' }))).toMatchObject({
      kind: 'file',
      title: '/c.md',
      body: '',
    });
    expect(toolPreview('Write', JSON.stringify({ file_path: '/d', content: 'hi' }))).toMatchObject({
      kind: 'file',
      title: '/d',
      body: 'hi',
    });
    expect(toolPreview('Grep', '{"pattern":"x"}').body).toContain('"pattern": "x"');
    expect(toolPreview('Bash', '{"command":"cut at 32 K')).toEqual({
      kind: 'text',
      title: 'Bash',
      body: '{"command":"cut at 32 K',
    });
  });
});

describe('resultText', () => {
  it('joins Bash stdout and stderr, unwraps strings and keeps raw text', () => {
    expect(resultText(JSON.stringify({ stdout: 'out', stderr: 'err' }))).toBe('out\nerr');
    expect(resultText(JSON.stringify('plain'))).toBe('plain');
    expect(resultText('not json')).toBe('not json');
    expect(resultText(null)).toBe('');
    expect(resultText(JSON.stringify({ output: 'ok\n', metadata: { exit_code: 0 } }))).toBe('ok\n');
  });
});

describe('session helpers', () => {
  const now = Date.parse('2026-12-07T10:00:30Z');
  it('reports unknown for a stale or history-only external session', () => {
    const base = { status: 'running', evidence: 'hook', lastSeen: '2026-12-07T10:00:00Z' };
    expect(sessionStatus(base, now)).toBe('running');
    expect(sessionStatus({ ...base, evidence: 'history' }, now)).toBe('unknown');
    expect(sessionStatus({ ...base, lastSeen: '2026-12-07T09:00:00Z' }, now)).toBe('unknown');
  });
  it('encodes the provider prefix in the detail link', () => {
    expect(sessionHref('claude:abc')).toBe('/sessions/claude%3Aabc');
  });
});
