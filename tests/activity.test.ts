import { describe, it, expect } from 'vitest';
import {
  describeEvent,
  type EventRow,
  type RunLike,
} from '../apps/web/components/shell/lib/activity';

const runs: RunLike[] = [{ id: 'run-1', prompt: 'Fix the login bug' }];
const base = (
  type: string,
  data: Record<string, any>,
  runId: string | null = 'run-1',
): EventRow => ({
  id: 'e1',
  runId,
  type,
  data,
  at: '2026-11-23T00:00:00.000Z',
});

describe('describeEvent', () => {
  it('describes a status event with the run prompt and label', () => {
    const activity = describeEvent(base('status', { status: 'running' }), runs);
    expect(activity?.text).toBe('Run «Fix the login bug» is now running');
    expect(activity?.tags).toEqual(['status']);
  });

  it('describes a tool event', () => {
    const activity = describeEvent(base('tool', { toolName: 'Read' }), runs);
    expect(activity?.text).toBe('Using Read');
  });

  it('describes an approval event with the approval tag', () => {
    const activity = describeEvent(base('approval', { toolName: 'Bash' }), runs);
    expect(activity?.text).toBe('Permission requested: Bash');
    expect(activity?.tags).toEqual(['approval']);
  });

  it('describes an error event', () => {
    const activity = describeEvent(base('error', { message: 'Provider timed out' }), runs);
    expect(activity?.text).toBe('Provider timed out');
  });

  it('describes managed and external session events', () => {
    const managed = describeEvent(base('session', { managed: true, status: 'running' }), runs);
    const external = describeEvent(
      base('session', { managed: false, status: 'running' }, null),
      runs,
    );
    expect(managed?.tags).toContain('managed');
    expect(external?.tags).toContain('external');
  });

  it('drops session events without a status instead of saying "undefined" (#189)', () => {
    expect(describeEvent(base('session', { managed: false }, null), runs)).toBeNull();
    expect(describeEvent(base('session', { managed: true }), runs)).toBeNull();
  });

  it('drops external sessions falling back to unknown, keeps managed ones (#189)', () => {
    expect(
      describeEvent(base('session', { managed: false, status: 'unknown' }, null), runs),
    ).toBeNull();
    expect(
      describeEvent(base('session', { managed: true, status: 'unknown' }), runs)?.tags,
    ).toContain('managed');
  });

  it('returns null for message and usage events so they do not flood the feed', () => {
    expect(describeEvent(base('message', { text: 'hi' }), runs)).toBeNull();
    expect(describeEvent(base('usage', { tokens: 10 }), runs)).toBeNull();
  });

  const budget = { scope: 'project', period: 'month', limitUsd: '10.0000', capUsd: 5 };

  it('describes a budget warning with the budget tag', () => {
    const activity = describeEvent(base('budget_warning', { ...budget, committedUsd: 8 }), runs);
    expect(activity?.text).toBe('Budget warning: $8.00 of $10.00 committed (month project budget)');
    expect(activity?.tags).toEqual(['budget']);
  });

  it('describes a run blocked at dispatch', () => {
    const activity = describeEvent(base('budget_stopped', { ...budget, committedUsd: 7 }), runs);
    expect(activity?.text).toBe(
      'Run blocked: $7.00 committed + $5.00 for this run > $10.00 (month project budget)',
    );
    expect(activity?.tags).toEqual(['budget']);
  });

  it('describes a run stopped at its cap', () => {
    const activity = describeEvent(
      base('budget_stopped', { runId: 'run-1', capUsd: 5, actualUsd: 5.25 }),
      runs,
    );
    expect(activity?.text).toBe('Run stopped at its $5.00 cap after $5.25');
    expect(activity?.tags).toEqual(['budget']);
  });

  const resolved = { kind: 'permission', title: 'Bash', remembered: [], agentName: 'Devon' };

  it('describes approved, rejected and always-allowed permission decisions', () => {
    const allow = describeEvent(
      base('approval_resolved', { ...resolved, decision: 'allow' }),
      runs,
    );
    const deny = describeEvent(base('approval_resolved', { ...resolved, decision: 'deny' }), runs);
    const always = describeEvent(
      base('approval_resolved', { ...resolved, decision: 'allow', remembered: ['bash', 'write'] }),
      runs,
    );
    expect(allow?.text).toBe('Approved: Bash');
    expect(deny?.text).toBe('Rejected: Bash');
    expect(always?.text).toBe('Always allowed Run commands, Write files for Devon');
    expect(allow?.tags).toEqual(['approval']);
  });

  it('describes budget decisions with the budget tag', () => {
    const data = { kind: 'budget', title: 'Budget limit reached: Team', remembered: [] };
    const allow = describeEvent(base('approval_resolved', { ...data, decision: 'allow' }), runs);
    const deny = describeEvent(base('approval_resolved', { ...data, decision: 'deny' }), runs);
    expect(allow?.text).toBe('Allowed run «Fix the login bug» past the budget');
    expect(deny?.text).toBe('Kept waiting: Budget limit reached: Team');
    expect(allow?.tags).toEqual(['budget']);
  });

  it('describes routine confirmations and skipped occurrences with the schedule tag', () => {
    const data = { kind: 'routine', title: 'Run Triage now?', remembered: [] };
    const allow = describeEvent(base('approval_resolved', { ...data, decision: 'allow' }), runs);
    const deny = describeEvent(base('approval_resolved', { ...data, decision: 'deny' }), runs);
    expect(allow?.text).toBe('Confirmed: Run Triage now?');
    expect(deny?.text).toBe('Skipped: Run Triage now?');
    expect(allow?.tags).toEqual(['schedule']);
    const skipped = describeEvent(
      base('schedule_skipped', { name: 'Triage', occurrence: '2027-03-01T08:00:00Z' }),
      runs,
    );
    expect(skipped?.text).toMatch(/^Skipped Triage at /);
    expect(skipped?.tags).toEqual(['schedule']);
  });

  it('describes workflow inbox answers with the handoff tag', () => {
    const data = { kind: 'workflow', title: 'Start QA?', remembered: [] };
    const allow = describeEvent(base('approval_resolved', { ...data, decision: 'allow' }), runs);
    const deny = describeEvent(base('approval_resolved', { ...data, decision: 'deny' }), runs);
    expect(allow?.text).toBe('Workflow continued: Start QA?');
    expect(deny?.text).toBe('Workflow stopped: Start QA?');
    expect(deny?.tags).toEqual(['handoff']);
  });

  it('describes a workflow hand-off with agents, step and pick reason', () => {
    const handoff = (data: Record<string, any>) => describeEvent(base('handoff', data), runs);
    const start = handoff({ toAgentName: 'Ada', toStep: 'Develop', pick: 'idle' });
    expect(start).toMatchObject({ text: 'Workflow → Ada: Develop (idle)', tags: ['handoff'] });
    expect(
      handoff({ fromAgentName: 'Ada', toAgentName: 'Quinn', toStep: 'QA', pick: 'least busy' })
        ?.text,
    ).toBe('Ada → Quinn: QA (least busy)');
  });

  it('returns null for an unknown event type', () => {
    expect(describeEvent(base('unknown', {}), runs)).toBeNull();
  });
});
