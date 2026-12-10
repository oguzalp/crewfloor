import { describe, it, expect } from 'vitest';
import {
  activeRunsIn,
  killSwitchMessage,
  readKillSwitch,
} from '../apps/web/components/shell/lib/kill-switch';

const agent = '00000000-0000-4000-8000-000000000001';
const snapshot = {
  agents: [{ id: agent, departmentId: 'd1' }, { id: 'a2' }],
  runs: [
    { id: 'r1', status: 'running', agentId: agent },
    { id: 'r2', status: 'completed', agentId: agent },
    { id: 'r3', status: 'queued', agentId: 'a2' },
    { id: 'r4', status: 'waiting_approval', agentId: null },
  ],
};

describe('readKillSwitch', () => {
  it('defaults to nothing paused and reads a stored value', () => {
    expect(readKillSwitch({})).toEqual({ all: false, agents: [], departments: [] });
    expect(readKillSwitch({ killSwitch: { agents: [agent] } }).agents).toEqual([agent]);
  });
  it('shows a damaged value as nothing paused instead of crashing the shell', () => {
    expect(readKillSwitch({ killSwitch: { agents: ['not-a-uuid'] } }).agents).toEqual([]);
  });
});

describe('activeRunsIn', () => {
  it('counts non-terminal runs per scope', () => {
    expect(activeRunsIn(snapshot, 'all').map((r) => r.id)).toEqual(['r1', 'r3', 'r4']);
    expect(activeRunsIn(snapshot, 'agent', agent).map((r) => r.id)).toEqual(['r1']);
    expect(activeRunsIn(snapshot, 'department', 'd1').map((r) => r.id)).toEqual(['r1']);
  });
});

describe('killSwitchMessage', () => {
  const none = { cancelled: 0, signalled: 0, failed: [] };
  it('names pause and resume', () => {
    expect(killSwitchMessage('pause', 'Engineering', none)).toBe('Paused Engineering');
    expect(killSwitchMessage('resume', 'Engineering', none)).toBe('Resumed Engineering');
  });
  it('reports cancelled, signalled and failed for stop', () => {
    expect(killSwitchMessage('stop', 'all', none)).toBe('Stopped all: cancelled 0 runs');
    expect(
      killSwitchMessage('stop', 'all', {
        cancelled: 1,
        signalled: 2,
        failed: [{ runId: 'r', error: 'x' }],
      }),
    ).toBe('Stopped all: cancelled 1 run, signalled 2 runs to stop, 1 failed');
  });
});
