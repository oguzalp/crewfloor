import { describe, expect, it } from 'vitest';
import {
  nextStep,
  reportTestsSchema,
  testsGateFailure,
  workflowSchema,
  type TestSuiteResult,
} from '../packages/shared/src/index';

const suite = (over: Partial<TestSuiteResult> = {}): TestSuiteResult => ({
  suite: 'unit',
  passed: 10,
  failed: 0,
  skipped: 0,
  coverage: null,
  ...over,
});
const state = { currentStepId: 'd', loops: {}, depth: 0, loopLimit: 3, maxDepth: 8 };
const done = { status: 'completed' as const, reason: null };
const steps = (transition: object) => [
  { id: 'd', name: 'Develop', transition: transition as any },
  { id: 'q', name: 'QA', transition: { on_complete: { end: true as const } } },
];
const routed = {
  on_outcome: { success: { step: 'QA' }, failed: { back: 'Develop' } },
  require_tests: { min_coverage: 80 },
};

describe('#10 require_tests gate', () => {
  it('lets a successful step go on when the tests pass', () => {
    const tests = [suite({ coverage: 91 })];
    expect(nextStep(state, steps(routed), { ...done, outcome: 'success', tests })).toMatchObject({
      kind: 'step',
      stepId: 'q',
    });
  });

  it('takes the failed route when tests are missing, failing or under the coverage', () => {
    for (const tests of [[], [suite({ failed: 2, coverage: 95 })], [suite({ coverage: 50 })]])
      expect(nextStep(state, steps(routed), { ...done, outcome: 'success', tests })).toMatchObject({
        kind: 'step',
        back: true,
        stepId: 'd',
      });
  });

  it('escalates as tests_gate when the step has no failed route', () => {
    const t = { on_complete: { step: 'QA' }, require_tests: {} };
    expect(nextStep(state, steps(t), { ...done, tests: [suite({ failed: 1 })] })).toMatchObject({
      kind: 'escalate',
      reason: 'tests_gate',
      error: 'Tests failed: unit (1)',
    });
    expect(nextStep(state, steps(t), { ...done, tests: [suite()] })).toMatchObject({
      kind: 'step',
      stepId: 'q',
    });
  });

  it('leaves a failed or blocked report and a failed run alone', () => {
    expect(nextStep(state, steps(routed), { ...done, outcome: 'failed', tests: [] })).toMatchObject(
      { kind: 'step', back: true },
    );
    expect(nextStep(state, steps(routed), { status: 'failed', reason: null })).toEqual({
      kind: 'wait',
      reason: 'step_failed',
    });
  });

  it('explains each miss', () => {
    expect(testsGateFailure({}, [])).toMatch(/no test results/);
    expect(testsGateFailure({ suites: ['unit', 'E2E'] }, [suite()])).toBe(
      'No test results for "E2E"',
    );
    expect(testsGateFailure({ suites: ['UNIT'] }, [suite()])).toBeNull();
    expect(testsGateFailure({ allow_failed: true }, [suite({ failed: 3 })])).toBeNull();
    expect(testsGateFailure({ min_coverage: 80 }, [suite()])).toBe(
      'Coverage under 80%: unit (not reported)',
    );
  });

  it('is refused on a merge step', () => {
    const parsed = workflowSchema.safeParse({
      name: 'W',
      projectId: '00000000-0000-4000-8000-000000000001',
      steps: [
        {
          name: 'Merge',
          targetKind: 'merge_gate',
          target: 'merge',
          promptTemplate: '',
          transition: { on_complete: { end: true }, require_tests: {} },
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('#10 report_tests body', () => {
  it('accepts a suite and refuses bad counts, coverage and long failure lists', () => {
    expect(reportTestsSchema.parse({ suite: 'unit', passed: 1, failed: 0 })).toMatchObject({
      skipped: 0,
    });
    for (const bad of [
      { suite: 'unit', passed: -1, failed: 0 },
      { suite: 'unit', passed: 1, failed: 0, coverage: 101 },
      { suite: 'unit', passed: 1, failed: 51, failures: Array(51).fill({ name: 'x' }) },
      { suite: '', passed: 1, failed: 0 },
      { suite: 'unit', passed: 1, failed: 0, extra: true },
    ])
      expect(reportTestsSchema.safeParse(bad).success).toBe(false);
  });
});
