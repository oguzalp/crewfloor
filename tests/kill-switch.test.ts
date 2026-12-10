import { describe, it, expect } from 'vitest';
import {
  applyKillSwitchAction,
  heldBy,
  killSwitchActionSchema,
  killSwitchSchema,
} from '../packages/shared/src/index';

const agent = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const dept = '00000000-0000-4000-8000-0000000000d1';
const free = killSwitchSchema.parse({});

describe('heldBy', () => {
  it('is free when nothing is paused', () => {
    expect(heldBy(free, { agentId: agent, departmentId: dept })).toBeNull();
  });
  it('names the broadest switch first', () => {
    const all = { all: true, agents: [agent], departments: [dept] };
    expect(heldBy(all, { agentId: agent, departmentId: dept })).toBe('all');
    expect(heldBy({ ...all, all: false }, { agentId: agent, departmentId: dept })).toBe(
      'department',
    );
    expect(heldBy({ ...free, agents: [agent] }, { agentId: agent, departmentId: dept })).toBe(
      'agent',
    );
  });
  it('does not hold other agents or departments', () => {
    const state = { all: false, agents: [agent], departments: [dept] };
    expect(heldBy(state, { agentId: other, departmentId: null })).toBeNull();
  });
  it('holds an agentless run only by all', () => {
    expect(heldBy({ ...free, agents: [agent], departments: [dept] }, { agentId: null })).toBeNull();
    expect(heldBy({ ...free, all: true }, { agentId: null })).toBe('all');
  });
});

describe('killSwitchActionSchema', () => {
  it.each(['agent', 'department'])('requires an id for %s', (scope) => {
    expect(killSwitchActionSchema.safeParse({ scope, action: 'pause' }).success).toBe(false);
    expect(killSwitchActionSchema.safeParse({ scope, id: agent, action: 'pause' }).success).toBe(
      true,
    );
  });
  it('rejects an unknown action or scope', () => {
    expect(killSwitchActionSchema.safeParse({ scope: 'all', action: 'halt' }).success).toBe(false);
    expect(killSwitchActionSchema.safeParse({ scope: 'project', action: 'pause' }).success).toBe(
      false,
    );
  });
});

describe('applyKillSwitchAction', () => {
  it('pauses idempotently and stop pauses as well', () => {
    const once = applyKillSwitchAction(free, { scope: 'agent', id: agent, action: 'pause' });
    const twice = applyKillSwitchAction(once, { scope: 'agent', id: agent, action: 'stop' });
    expect(twice.agents).toEqual([agent]);
    expect(applyKillSwitchAction(free, { scope: 'all', action: 'stop' }).all).toBe(true);
  });
  it('resumes only its own scope and is a no-op when not paused', () => {
    const state = { all: true, agents: [agent], departments: [dept] };
    expect(applyKillSwitchAction(state, { scope: 'all', action: 'resume' })).toEqual({
      ...state,
      all: false,
    });
    expect(
      applyKillSwitchAction(state, { scope: 'department', id: dept, action: 'resume' }).departments,
    ).toEqual([]);
    expect(applyKillSwitchAction(free, { scope: 'agent', id: other, action: 'resume' })).toEqual(
      free,
    );
  });
});
