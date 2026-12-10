import { describe, it, expect } from 'vitest';
import {
  currentTool,
  duration,
  liveText,
  runState,
  runsAhead,
  sendBlock,
  thinkLabel,
  type Turn,
} from '../apps/web/components/chat/chat-model';

describe('chat model (#122)', () => {
  it('labels Think by what the provider got', () => {
    expect(thinkLabel('high', 'medium')).toBe('Think High → Medium (model maximum)');
    expect(thinkLabel('high', 'high')).toBe('Think High');
    expect(thinkLabel('low', 'none')).toBe('Think not supported');
    expect(thinkLabel(null, 'none')).toBe('Think default');
    expect(thinkLabel('low', null)).toBe('Think Low');
    expect(thinkLabel(null, null)).toBe('Think default');
  });

  it('maps run statuses to agent states', () => {
    expect(runState(null)).toBe('idle');
    expect(runState('running')).toBe('working');
    expect(runState('waiting_approval')).toBe('waiting');
    expect(runState('queued', 'budget')).toBe('budget');
    expect(runState('cancelled', 'budget')).toBe('budget');
    expect(runState('completed')).toBe('done');
    expect(runState('interrupted')).toBe('error');
    expect(runState('cancelled')).toBe('idle');
    expect(runState('queued')).toBe('idle');
  });

  it('counts queued runs ahead', () => {
    const runs = [
      { status: 'queued', createdAt: '2026-12-01T10:00:00Z' },
      { status: 'running', createdAt: '2026-12-01T10:01:00Z' },
      { status: 'queued', createdAt: '2026-12-01T10:05:00Z' },
    ];
    expect(runsAhead(runs, '2026-12-01T10:05:00Z')).toBe(1);
  });

  it('reads live text and the current tool from events', () => {
    const events = [
      { type: 'message', data: { text: 'Hel' } },
      { type: 'message', data: { text: 'sub', parentToolUseId: 't0' } },
      { type: 'message', data: { text: 'progress', kind: 'progress' } },
      { type: 'tool', data: { name: 'Read', phase: 'started' } },
      { type: 'message', data: { text: 'lo' } },
    ];
    expect(liveText(events)).toBe('Hello');
    expect(currentTool(events)).toBe('Read');
    expect(currentTool([...events, { type: 'tool', data: { phase: 'completed' } }])).toBeNull();
    expect(currentTool([])).toBeNull();
  });

  it('blocks Send while active or interrupted, never after a failure', () => {
    const turn = (status: string) => ({ status }) as Turn;
    expect(sendBlock(undefined)).toBeNull();
    expect(sendBlock(turn('queued'))).toBe('active');
    expect(sendBlock(turn('waiting_approval'))).toBe('active');
    expect(sendBlock(turn('interrupted'))).toBe('interrupted');
    expect(sendBlock(turn('failed'))).toBeNull();
  });

  it('shows a duration for finished runs only', () => {
    const at = { createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:01:05Z' };
    expect(duration({ ...at, status: 'completed' })).toBe('1m 5s');
    expect(duration({ ...at, status: 'running' })).toBeNull();
  });
});
