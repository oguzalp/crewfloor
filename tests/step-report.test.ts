import { describe, it, expect } from 'vitest';
import {
  nextStep,
  outcomeWords,
  parseDependsOn,
  parseOutcome,
  parseReportList,
  renderStepPrompt,
  reportLine,
  transitionSchema,
  VERDICT_LINE,
  workflowSchema,
  type Transition,
} from '../packages/shared/src/workflows';
import {
  handoffSchema,
  handoffText,
  reviewTitle,
  STEP_REPORT_JSON_SCHEMA,
  stepReportSchema,
  type StoredReport,
} from '../packages/shared/src/platform';
import { batchCreateSchema, holdLabelsSchema } from '../packages/shared/src/batches';

const status: Transition = { on_outcome: { success: { step: 'Merge' }, failed: { back: 'Dev' } } };
const custom: Transition = {
  on_outcome: {
    success: { end: true },
    failed: { end: true },
    words: { marker: 'Result', success: ['ship it'], failed: ['nope'] },
  },
};

describe('parseOutcome (#106)', () => {
  it('reads STATUS and VERDICT lines with the default words, the last one winning', () => {
    expect(parseOutcome('Done.\n\nSTATUS: success')).toBe('success');
    expect(parseOutcome('VERDICT: approved')).toBe('success');
    expect(parseOutcome('**Verdict:** changes requested')).toBe('failed');
    expect(parseOutcome('Status: LGTM')).toBe('success');
    expect(parseOutcome('STATUS: blocked. The staging DB is gone')).toBe('blocked');
    expect(parseOutcome('Status: needs info')).toBe('blocked');
    expect(parseOutcome('STATUS: failed\n…\nSTATUS: success')).toBe('success');
    expect(parseOutcome('VERDICT: fail. Finding 2 is open')).toBe('failed');
  });

  it('refuses words it does not know and words that only start a longer word', () => {
    expect(parseOutcome('STATUS: shipped')).toBeNull();
    expect(parseOutcome('STATUS: passive')).toBeNull();
    expect(parseOutcome('The status: success of this is unclear')).toBeNull();
    expect(parseOutcome('no line at all')).toBeNull();
  });

  it("uses a step's own marker and words, still reading STATUS and VERDICT", () => {
    expect(parseOutcome('Result: ship it', custom)).toBe('success');
    expect(parseOutcome('result: Nope — tests are red', custom)).toBe('failed');
    expect(parseOutcome('STATUS: ship it', custom)).toBe('success');
    // The step replaced the success words, so the default ones no longer count.
    expect(parseOutcome('Result: approved', custom)).toBeNull();
    // Words it left alone keep their defaults.
    expect(parseOutcome('Result: blocked', custom)).toBe('blocked');
    expect(outcomeWords(custom).blocked).toEqual(['blocked', 'needs info']);
  });
});

describe('report line and prompt (#106)', () => {
  it('asks for the handoff status and names the fallback line with the step words', () => {
    expect(reportLine(status)).toContain('call the `handoff` tool once with `status`');
    expect(reportLine(status)).toContain(
      '`STATUS: success`, `STATUS: failed` or `STATUS: blocked`',
    );
    expect(reportLine(custom)).toContain('`Result: ship it`, `Result: nope` or `Result: blocked`');
  });

  it('keeps the VERDICT line for steps saved before #106 and adds nothing to plain steps', () => {
    const task = { title: 'T', description: 'D', url: null };
    expect(
      renderStepPrompt('Do it', task, '', {
        on_verdict: { pass: { end: true }, fail: { end: true } },
      }),
    ).toBe(`Do it\n\n${VERDICT_LINE}`);
    expect(renderStepPrompt('Do it', task, '', status)).toBe(`Do it\n\n${reportLine(status)}`);
    expect(renderStepPrompt('Do it', task, '', { on_complete: { end: true } })).toBe('Do it');
  });
});

describe('transition schema (#106)', () => {
  const flow = (steps: object[]) =>
    workflowSchema.safeParse({
      name: 'Ship',
      projectId: '00000000-0000-4000-8000-000000000001',
      steps,
    });
  const agent = (name: string, transition: object) => ({
    name,
    targetKind: 'role',
    target: 'Developer',
    promptTemplate: 'Do it',
    transition,
  });

  it('accepts a status transition with words and review lists', () => {
    expect(
      transitionSchema.safeParse({
        on_outcome: {
          success: { end: true },
          failed: { end: true },
          blocked: { escalate: true },
          words: { marker: 'Result', success: ['ship it'] },
        },
        review_if: ['warnings', 'questions'],
      }).success,
    ).toBe(true);
  });

  it('refuses a verdict and a status together, an empty word and an odd marker', () => {
    const both = {
      on_verdict: { pass: { end: true }, fail: { end: true } },
      on_outcome: { success: { end: true }, failed: { end: true } },
    };
    expect(transitionSchema.safeParse(both).success).toBe(false);
    const words = (w: object) => ({
      on_outcome: { success: { end: true }, failed: { end: true }, words: w },
    });
    expect(transitionSchema.safeParse(words({ success: [''] })).success).toBe(false);
    expect(transitionSchema.safeParse(words({ marker: 'RESULT:' })).success).toBe(false);
    expect(
      transitionSchema.safeParse({ review_if: ['vibes'], on_complete: { end: true } }).success,
    ).toBe(false);
  });

  it('checks status targets name real steps and keeps merge steps free of reports', () => {
    expect(
      flow([agent('Dev', { on_outcome: { success: { step: 'Nope' }, failed: { end: true } } })])
        .success,
    ).toBe(false);
    const merge = (transition: object) =>
      flow([
        agent('Dev', { on_complete: { step: 'Merge' } }),
        {
          name: 'Merge',
          targetKind: 'merge_gate',
          target: 'merge',
          promptTemplate: '',
          transition,
        },
      ]).success;
    expect(merge({ on_complete: { end: true } })).toBe(true);
    expect(merge({ on_outcome: { success: { end: true }, failed: { end: true } } })).toBe(false);
    expect(merge({ on_complete: { end: true }, review_if: ['warnings'] })).toBe(false);
  });
});

describe('nextStep with a reported status (#106)', () => {
  const steps = [
    { id: 'd', name: 'Dev', transition: { on_complete: { step: 'Review' } } },
    {
      id: 'r',
      name: 'Review',
      transition: { on_outcome: { success: { step: 'Merge' }, failed: { back: 'Dev' } } },
    },
    { id: 'm', name: 'Merge', transition: { on_complete: { end: true as const } } },
    {
      id: 'v',
      name: 'Old',
      transition: { on_verdict: { pass: { end: true as const }, fail: { back: 'Dev' } } },
    },
    {
      id: 'b',
      name: 'Ask',
      transition: {
        on_outcome: {
          success: { end: true as const },
          failed: { end: true as const },
          blocked: { back: 'Dev' },
        },
      },
    },
  ];
  const state = (currentStepId: string) => ({
    currentStepId,
    loops: {},
    depth: 1,
    loopLimit: 3,
    maxDepth: 8,
  });
  const done = { status: 'completed' as const, reason: null };

  it('routes success and failed to their targets', () => {
    expect(nextStep(state('r'), steps, { ...done, outcome: 'success' })).toMatchObject({
      kind: 'step',
      stepId: 'm',
    });
    expect(nextStep(state('r'), steps, { ...done, outcome: 'failed' })).toMatchObject({
      kind: 'step',
      back: true,
      stepId: 'd',
      loops: { Dev: 1 },
    });
  });

  it('escalates blocked by default and follows a blocked target when the step has one', () => {
    expect(nextStep(state('r'), steps, { ...done, outcome: 'blocked' })).toEqual({
      kind: 'escalate',
      reason: 'agent_blocked',
      stepId: 'r',
      loops: {},
      depth: 1,
    });
    expect(nextStep(state('b'), steps, { ...done, outcome: 'blocked' })).toMatchObject({
      kind: 'step',
      stepId: 'd',
    });
  });

  it('escalates a blocked report on a step of any kind without a blocked route (#109)', () => {
    for (const id of ['m', 'd'])
      expect(nextStep(state(id), steps, { ...done, outcome: 'blocked' })).toMatchObject({
        kind: 'escalate',
        reason: 'agent_blocked',
        stepId: id,
      });
  });

  it('names the words it looked for when a status step ends without one', () => {
    const next = nextStep(state('r'), steps, { ...done, outcome: null });
    expect(next).toMatchObject({ kind: 'escalate', reason: 'step_failed', stepId: 'r' });
    expect(next.kind === 'escalate' && next.error).toMatch(
      /without a status: no handoff status and no "STATUS: …" line \(success, pass/,
    );
  });

  it('reads a status on an old verdict step, and blocked there escalates', () => {
    expect(nextStep(state('v'), steps, { ...done, outcome: 'success' })).toEqual({ kind: 'end' });
    expect(nextStep(state('v'), steps, { ...done, outcome: 'failed' })).toMatchObject({
      stepId: 'd',
    });
    expect(nextStep(state('v'), steps, { ...done, outcome: 'blocked' })).toMatchObject({
      kind: 'escalate',
      reason: 'agent_blocked',
    });
    // A verdict alone still counts on a status step.
    expect(nextStep(state('r'), steps, { ...done, verdict: 'pass' })).toMatchObject({
      stepId: 'm',
    });
  });
});

describe('report lists and hand-off text (#106)', () => {
  it('reads the bullets under an Assumptions, Warnings or Questions heading', () => {
    const answer = [
      'Implemented it.',
      '',
      '## Assumptions',
      '- Used UTC for dates',
      '* Kept the old endpoint',
      '',
      '**Warnings:**',
      '1. Coverage dropped by 1%',
      'Next paragraph',
      'Questions:',
      '',
    ].join('\n');
    expect(parseReportList(answer, 'assumptions')).toEqual([
      'Used UTC for dates',
      'Kept the old endpoint',
    ]);
    expect(parseReportList(answer, 'warnings')).toEqual(['Coverage dropped by 1%']);
    expect(parseReportList(answer, 'questions')).toEqual([]);
    expect(parseReportList('nothing here', 'warnings')).toEqual([]);
  });

  it('gives the next step the summary, the lists and the payload', () => {
    expect(
      handoffText({
        summary: 'Opened the PR',
        warnings: ['Flaky test skipped locally'],
        artifacts: ['https://github.com/o/r/pull/1'],
        payload: { n: 1 },
      }),
    ).toBe(
      'Opened the PR\n\nWarnings:\n- Flaky test skipped locally\n\nArtifacts:\n- https://github.com/o/r/pull/1\n\n{\n  "n": 1\n}',
    );
    expect(handoffText({ summary: 'Only this' })).toBe('Only this');
  });

  it('accepts a handoff status with lists and a report with defaults', () => {
    expect(
      handoffSchema.safeParse({ summary: 'x', status: 'blocked', questions: ['Which DB?'] })
        .success,
    ).toBe(true);
    expect(handoffSchema.safeParse({ summary: 'x', status: 'done' }).success).toBe(false);
    expect(stepReportSchema.parse({ status: 'success', summary: 'x' })).toEqual({
      status: 'success',
      summary: 'x',
      warnings: [],
      assumptions: [],
      questions: [],
      artifacts: [],
    });
    expect(STEP_REPORT_JSON_SCHEMA.required).toEqual(['status', 'summary']);
    expect(STEP_REPORT_JSON_SCHEMA.properties.status.enum).toEqual([
      'success',
      'failed',
      'blocked',
    ]);
  });
});

describe('reviewTitle (#106)', () => {
  const steps = [{ id: 'm', name: 'Merge' }];
  const report = (extra: Partial<StoredReport>): StoredReport => ({
    status: 'success',
    summary: 'ok',
    warnings: [],
    assumptions: [],
    questions: [],
    artifacts: [],
    source: 'handoff',
    ...extra,
  });
  const rule: Transition = { ...status, review_if: ['warnings', 'questions'] };

  it('asks a person only for a success with a listed, non-empty list', () => {
    expect(reviewTitle(rule, report({ warnings: ['a', 'b'] }), steps, 'm')).toBe(
      'Review 2 warnings before Merge',
    );
    expect(reviewTitle(rule, report({ warnings: ['a'], questions: ['q'] }), steps, 'm')).toBe(
      'Review 1 warnings, 1 open questions before Merge',
    );
    expect(reviewTitle(rule, report({ assumptions: ['a'] }), steps, 'm')).toBeNull();
    expect(reviewTitle(rule, report({ status: 'failed', warnings: ['a'] }), steps, 'm')).toBeNull();
    expect(reviewTitle(status, report({ warnings: ['a'] }), steps, 'm')).toBeNull();
    expect(reviewTitle(rule, null, steps, 'm')).toBeNull();
  });
});

describe('dependency phrases and hold labels (#106)', () => {
  it('reads Depends on, Blocked by and Requires lines', () => {
    expect(parseDependsOn('Blocked by #12\nRequires: #13, #12\n- depends on #14')).toEqual([
      '#12',
      '#13',
      '#14',
    ]);
    expect(parseDependsOn('This requires care, see #9 later')).toEqual([]);
  });

  it('takes a batch’s own hold labels and bounds them', () => {
    const base = {
      projectId: '00000000-0000-4000-8000-000000000002',
      workflowId: '00000000-0000-4000-8000-000000000003',
    };
    expect(batchCreateSchema.parse({ ...base, excludeLabels: ['on-hold'] }).excludeLabels).toEqual([
      'on-hold',
    ]);
    expect(batchCreateSchema.parse({ ...base, excludeLabels: [] }).excludeLabels).toEqual([]);
    expect(holdLabelsSchema.safeParse(Array(21).fill('x')).success).toBe(false);
  });
});
