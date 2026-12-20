import { describe, expect, it } from 'vitest';
import {
  BRANCH_HANDOFF_MAX,
  joinHandoff,
  joinOutcome,
  workflowSchema,
} from '../packages/shared/src/workflows';
import { joinReports } from '../apps/api/src/workflow-parallel';
import { newDraftStep, parallelDefaults } from '../apps/web/components/workflows/workflow-draft';
import { slotsOf } from '../apps/web/components/workflows/workflow-graph';
import { branchBadges, stepSubtitle } from '../apps/web/components/workflows/step-summary';

const projectId = '00000000-0000-4000-8000-000000000001';
const branch = (name: string, extra: object = {}) => ({
  name,
  targetKind: 'role',
  target: 'Reviewer',
  promptTemplate: 'Check {{handoff}}',
  ...extra,
});
const flow = (parallel: object) => ({
  name: 'Checks',
  projectId,
  steps: [
    {
      name: 'Checks',
      targetKind: 'parallel',
      target: 'parallel',
      promptTemplate: '',
      branches: [branch('QA'), branch('Security')],
      transition: { on_outcome: { success: { end: true }, failed: { end: true } } },
      ...parallel,
    },
  ],
});
const errors = (input: object) => {
  const r = workflowSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe('parallel step contract (#139)', () => {
  it('accepts 2 to 5 branches with a status or complete transition, and approval before', () => {
    expect(errors(flow({}))).toEqual([]);
    expect(
      errors(flow({ approvalBefore: true, transition: { on_complete: { end: true } } })),
    ).toEqual([]);
    const five = ['A', 'B', 'C', 'D', 'E'].map((n) => branch(n));
    expect(errors(flow({ branches: five }))).toEqual([]);
  });
  it('refuses too few, too many or duplicate branches and a bad fixed agent', () => {
    expect(errors(flow({ branches: [branch('QA')] }))).toContain('Add at least 2 branches');
    const six = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => branch(n));
    expect(errors(flow({ branches: six })).length).toBeGreaterThan(0);
    expect(errors(flow({ branches: [branch('QA'), branch('qa')] }))).toContain(
      'Branch names must be unique',
    );
    expect(
      errors(
        flow({ branches: [branch('QA'), branch('Sec', { targetKind: 'agent', target: 'x' })] }),
      ),
    ).toContain('Use an agent id');
    expect(
      errors(flow({ branches: [branch('QA'), branch('Sec', { promptTemplate: '' })] })),
    ).toContain('Write a prompt');
  });
  it('refuses a hand-off, label, verdict or tests gate transition', () => {
    for (const transition of [
      { on_complete: { end: true }, on_handoff: { end: true } },
      { on_verdict: { pass: { end: true }, fail: { end: true } } },
      { on_complete: { end: true }, require_tests: { min_coverage: 80 } },
    ])
      expect(errors(flow({ transition }))).toContain(
        'A parallel step goes on by its joined status, or when it completes',
      );
  });
  it('refuses branches on any other step', () => {
    expect(
      errors({
        name: 'X',
        projectId,
        steps: [
          {
            name: 'Dev',
            targetKind: 'role',
            target: 'Developer',
            promptTemplate: 'Do it',
            branches: [branch('QA'), branch('Sec')],
            transition: { on_complete: { end: true } },
          },
        ],
      }),
    ).toContain('Only a parallel step has branches');
  });
});

describe('joining branches (#139)', () => {
  it('joins statuses: blocked wins, then failed, else success; a missing status is none', () => {
    expect(joinOutcome(['success', 'success'])).toBe('success');
    expect(joinOutcome(['success', 'failed'])).toBe('failed');
    expect(joinOutcome(['failed', 'blocked', 'success'])).toBe('blocked');
    expect(joinOutcome(['success', null])).toBeNull();
  });
  it('hands on each branch under its heading, each cut at the limit', () => {
    const text = joinHandoff([
      { branch: 'QA', text: 'All green.' },
      { branch: 'Security', text: 'x'.repeat(BRANCH_HANDOFF_MAX + 10) },
      { branch: 'Docs', text: '  ' },
    ]);
    expect(text).toContain('### QA\nAll green.');
    expect(text).toContain(`### Security\n${'x'.repeat(BRANCH_HANDOFF_MAX)}…`);
    expect(text).toContain('### Docs\n(no reply)');
  });
  it('joins reports with the branch name on every summary and list item', () => {
    const report = (status: 'success' | 'blocked', summary: string, questions: string[] = []) => ({
      status,
      summary,
      warnings: [],
      assumptions: [],
      questions,
      artifacts: [],
      source: 'text' as const,
    });
    const joined = joinReports(
      [{ branch: 'QA' }, { branch: 'Security' }],
      [report('success', 'Fine'), report('blocked', 'Need access', ['Which tenant?'])],
      'blocked',
    );
    expect(joined).toMatchObject({
      status: 'blocked',
      summary: 'QA: Fine\nSecurity: Need access',
      questions: ['Security: Which tenant?'],
    });
    expect(joinReports([{ branch: 'QA' }], [null], null)).toBeNull();
  });
});

describe('parallel step in the editor (#139)', () => {
  it('starts with two role branches and a status, and routes without a hand-off slot', () => {
    const step = newDraftStep('parallel', [], []);
    expect(step).toMatchObject({ targetKind: 'parallel', target: 'parallel', promptTemplate: '' });
    expect(step.branches).toHaveLength(2);
    expect(slotsOf(step)).toEqual(['success', 'failed', 'blocked']);
    expect(parallelDefaults().branches?.map((b) => b.targetKind)).toEqual(['role', 'role']);
  });
  it('names the branches as the subtitle and shows live branch states as badges', () => {
    const step = { ...newDraftStep('parallel', [], []), id: 's', position: 0 };
    expect(stepSubtitle(step, [])).toBe('Branch A ‖ Branch B');
    expect(
      branchBadges([
        { branch: 'QA', status: 'running', outcome: null },
        { branch: 'Security', status: 'completed', outcome: 'failed' },
      ]),
    ).toEqual(['QA: running', 'Security: failed']);
  });
});
