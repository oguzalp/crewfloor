import { describe, it, expect } from 'vitest';
import {
  decodeTarget,
  encodeTarget,
  newStep,
  rolePick,
  validateForm,
  workflowToForm,
} from '../apps/web/components/workflows/workflow-form';

const projectId = '00000000-0000-4000-8000-000000000001';
const form = (steps = [{ ...newStep(1), target: 'Dev' }]) => ({
  ...workflowToForm(null, projectId),
  name: 'Flow',
  steps,
});

describe('workflow editor validation', () => {
  it('builds the body with a trigger only when a status is chosen', () => {
    expect(validateForm(form()).body).toMatchObject({ trigger: null, loopLimit: 3 });
    const sourceId = '00000000-0000-4000-8000-000000000002';
    expect(validateForm({ ...form(), status: 'review', sourceId }).body?.trigger).toEqual({
      status: 'review',
      sourceId,
    });
  });

  it('names a missing target on the step that lacks it', () => {
    const a = { ...newStep(1), name: 'A', target: 'Dev', transition: {} };
    const b = {
      ...newStep(2),
      name: 'B',
      target: 'Dev',
      transition: { on_verdict: { pass: { end: true as const }, fail: decodeTarget('')! } },
    };
    expect(validateForm(form([a, b])).errors).toEqual({
      'steps.0': 'A step needs a transition',
      'steps.1': 'Choose where this goes',
    });
  });

  it('refuses a back to a later step and an unknown step inline', () => {
    const a = {
      ...newStep(1),
      name: 'A',
      target: 'Dev',
      transition: { on_complete: { back: 'B' } },
    };
    const b = {
      ...newStep(2),
      name: 'B',
      target: 'Dev',
      transition: { on_complete: { step: 'Z' } },
    };
    expect(validateForm(form([a, b])).errors).toEqual({
      'steps.0': '"B" comes later; go back only to this or an earlier step',
      'steps.1': 'Unknown step "Z"',
    });
  });

  it('round-trips every target through the select value', () => {
    for (const t of [
      { end: true as const },
      { escalate: true as const },
      { step: 'QA' },
      { back: 'Develop' },
    ])
      expect(decodeTarget(encodeTarget(t))).toEqual(t);
    expect(encodeTarget(undefined)).toBe('');
  });
});

describe('rolePick', () => {
  const [A, B] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'];
  const agents = [
    { id: A, name: 'Ada', role: 'Dev', maxConcurrentRuns: 1, departmentId: null },
    { id: B, name: 'Bo', role: 'Dev', maxConcurrentRuns: 1, departmentId: null },
  ];
  it('prefers the idle agent and skips paused ones', () => {
    const runs = [{ agentId: A, status: 'running', createdAt: '2026-11-30T10:00:00Z' }];
    expect(rolePick('Dev', agents, runs, {})).toBe('Bo (idle)');
    expect(rolePick('Dev', agents, [], { agents: [A, B] })).toBeNull();
  });
});
