import { describe, it, expect } from 'vitest';
import type { EventRow } from '../apps/web/components/shell/lib/activity';
import { phraseFor } from '../apps/web/components/voice/phrases';
import { createSpeaker, type Preset } from '../apps/web/components/voice/speaker';

const agents = [
  { id: 'a-sage', name: 'Sage', voice: 'formal' },
  { id: 'a-ada', name: 'Ada', voice: null },
  { id: 'a-mute', name: 'Mute', voice: 'silent' },
];
const runs = [
  { id: 'r-sage', agentId: 'a-sage' },
  { id: 'r-ada', agentId: 'a-ada' },
  { id: 'r-mute', agentId: 'a-mute' },
  { id: 'r-none', agentId: null },
];
const event = (type: string, data: Record<string, any>, runId = 'r-sage'): EventRow => ({
  id: 'e',
  runId,
  type,
  data,
  at: '2026-12-02T00:00:00.000Z',
});

function setup() {
  let clock = 0;
  const spoken: { text: string; preset: Preset }[] = [];
  const speaker = createSpeaker(
    (text, preset) => spoken.push({ text, preset }),
    () => clock,
  );
  const on = { on: true, runs, agents };
  return { spoken, speaker, on, tick: (ms: number) => (clock += ms) };
}

describe('phraseFor', () => {
  it.each([
    [event('approval', { toolName: 'Bash' }), 'Sage is waiting for your approval.'],
    [event('budget_stopped', { capUsd: 1 }), 'Sage was stopped by the budget.'],
    [event('status', { status: 'completed' }), 'Sage finished the run.'],
    [event('status', { status: 'failed' }), "Sage's run failed."],
    [event('artifact', { kind: 'merge', sha: 'abc' }), 'Sage merged the pull request.'],
    [
      event('handoff', { fromAgentName: 'Sage', toAgentId: 'a-ada', toAgentName: 'Ada' }),
      'Sage handed off to Ada.',
    ],
  ])('speaks %#', (e, text) => {
    expect(phraseFor(e, runs, agents)?.text).toBe(text);
  });

  it('marks only approvals urgent and names the agent', () => {
    expect(phraseFor(event('approval', {}), runs, agents)).toMatchObject({
      agentId: 'a-sage',
      agentName: 'Sage',
      urgent: true,
    });
    expect(phraseFor(event('status', { status: 'completed' }), runs, agents)?.urgent).toBe(false);
  });

  it('stays quiet for noisy events and for agentless runs except approvals', () => {
    expect(phraseFor(event('tool', { toolName: 'Read' }), runs, agents)).toBeNull();
    expect(phraseFor(event('status', { status: 'running' }), runs, agents)).toBeNull();
    expect(phraseFor(event('artifact', { kind: 'diff' }), runs, agents)).toBeNull();
    expect(phraseFor(event('status', { status: 'completed' }, 'r-none'), runs, agents)).toBeNull();
    expect(phraseFor(event('approval', {}, 'r-none'), runs, agents)?.text).toBe(
      'A run is waiting for your approval.',
    );
  });
});

describe('createSpeaker', () => {
  it('speaks an approval once with the agent name and preset', () => {
    const { spoken, speaker, on } = setup();
    speaker(event('approval', { toolName: 'Bash' }), on);
    expect(spoken).toEqual([{ text: 'Sage is waiting for your approval.', preset: 'formal' }]);
  });

  it('uses calm when the agent has no voice set', () => {
    const { spoken, speaker, on } = setup();
    speaker(event('status', { status: 'completed' }, 'r-ada'), on);
    expect(spoken[0].preset).toBe('calm');
  });

  it('never speaks for Silent agents or with voice off', () => {
    const { spoken, speaker, on } = setup();
    speaker(event('approval', {}, 'r-mute'), on);
    speaker(event('approval', {}), { ...on, on: false });
    expect(spoken).toEqual([]);
  });

  it('speaks at most one phrase per agent per 10 s, except approvals', () => {
    const { spoken, speaker, on, tick } = setup();
    for (let i = 0; i < 10; i++) {
      speaker(event('status', { status: i % 2 ? 'completed' : 'failed' }), on);
      tick(500);
    }
    expect(spoken).toHaveLength(1);
    speaker(event('approval', {}), on);
    speaker(event('approval', {}), on);
    expect(spoken).toHaveLength(3);
    speaker(event('status', { status: 'completed' }, 'r-ada'), on);
    expect(spoken).toHaveLength(4);
    tick(10_000);
    speaker(event('status', { status: 'completed' }), on);
    expect(spoken).toHaveLength(5);
  });
});
