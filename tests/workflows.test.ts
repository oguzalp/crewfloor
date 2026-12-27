import { describe, it, expect } from 'vitest';
import {
  findCycle,
  handoffsNeeded,
  handoffsShort,
  hasLabel,
  nextStep,
  parseDependsOn,
  parseVerdict,
  pickReason,
  rankAgents,
  renderStepPrompt,
  transitionSchema,
  VERDICT_LINE,
  workflowSchema,
} from '../packages/shared/src/workflows';

const projectId = '00000000-0000-4000-8000-000000000001';
const step = (name: string, transition: object, extra: object = {}) => ({
  name,
  targetKind: 'role',
  target: 'Developer',
  promptTemplate: 'Do {{task.title}}',
  transition,
  ...extra,
});

describe('workflowSchema', () => {
  it('accepts a Developer → QA loop with defaults', () => {
    const parsed = workflowSchema.parse({
      name: 'Dev and QA',
      projectId,
      steps: [
        step('Develop', { on_complete: { step: 'QA' } }),
        step('QA', { on_verdict: { pass: { end: true }, fail: { back: 'Develop' } } }),
      ],
    });
    expect(parsed).toMatchObject({ trigger: null, enabled: false, loopLimit: 3, maxDepth: null });
    expect(parsed.steps[0].approvalBefore).toBe(false);
  });

  it('refuses unknown step names, duplicates and a non-uuid agent target', () => {
    const result = workflowSchema.safeParse({
      name: 'Bad',
      projectId,
      steps: [
        step('A', { on_complete: { step: 'Missing' } }),
        step('A', { on_complete: { end: true } }, { targetKind: 'agent', target: 'Ada' }),
      ],
    });
    expect(result.success).toBe(false);
    const messages = result.error!.issues.map((x) => x.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Unknown step "Missing"',
        'Step names must be unique',
        'Use an agent id',
      ]),
    );
  });

  it('refuses a back to a later step with a message on the step transition', () => {
    const result = workflowSchema.safeParse({
      name: 'Backwards',
      projectId,
      steps: [
        step('Develop', { on_complete: { back: 'QA' } }),
        step('QA', { on_verdict: { pass: { end: true }, fail: { back: 'QA' } } }),
      ],
    });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['steps', 0, 'transition'],
        message: '"QA" comes later; go back only to this or an earlier step',
      }),
    ]);
  });

  it('refuses an empty transition, an empty step list and a trigger on an unknown status', () => {
    expect(transitionSchema.safeParse({}).success).toBe(false);
    expect(transitionSchema.safeParse({ on_complete: { end: false } }).success).toBe(false);
    expect(workflowSchema.safeParse({ name: 'X', projectId, steps: [] }).success).toBe(false);
    const trigger = { status: 'todo' };
    const steps = [step('A', { on_complete: { end: true } })];
    expect(workflowSchema.safeParse({ name: 'X', projectId, trigger, steps }).success).toBe(false);
  });
});

describe('merge_gate step (#49)', () => {
  const flow = (merge: object) => ({
    name: 'Ship',
    projectId: '00000000-0000-4000-8000-000000000001',
    steps: [
      {
        name: 'Review',
        targetKind: 'role',
        target: 'qa',
        promptTemplate: 'Review it',
        transition: { on_verdict: { pass: { step: 'Merge' }, fail: { end: true } } },
      },
      {
        name: 'Merge',
        targetKind: 'merge_gate',
        target: 'merge',
        promptTemplate: '',
        transition: { on_complete: { end: true } },
        ...merge,
      },
    ],
  });
  it('needs no prompt, but an agent step still does', () => {
    expect(workflowSchema.safeParse(flow({})).success).toBe(true);
    const noPrompt = flow({});
    noPrompt.steps[0].promptTemplate = '';
    expect(workflowSchema.safeParse(noPrompt).success).toBe(false);
  });
  it('refuses a verdict or an approval on the merge step', () => {
    expect(workflowSchema.safeParse(flow({ approvalBefore: true })).success).toBe(false);
    const verdict = { on_verdict: { pass: { end: true }, fail: { end: true } } };
    expect(workflowSchema.safeParse(flow({ transition: verdict })).success).toBe(false);
  });
});

describe('branch step (#27)', () => {
  const flow = (branch: object) => ({
    name: 'Triage',
    projectId,
    steps: [
      {
        name: 'Triage',
        targetKind: 'branch',
        target: 'branch',
        promptTemplate: '',
        transition: {
          on_label: { label: 'needs-scoping', yes: { step: 'Scope' }, no: { step: 'Develop' } },
        },
        ...branch,
      },
      step('Scope', { on_complete: { step: 'Develop' } }),
      step('Develop', { on_complete: { end: true } }),
    ],
  });
  it('needs no prompt and goes only by its label', () => {
    expect(workflowSchema.safeParse(flow({})).success).toBe(true);
    expect(workflowSchema.safeParse(flow({ approvalBefore: true })).success).toBe(false);
    const both = {
      on_label: { label: 'x', yes: { end: true }, no: { end: true } },
      on_complete: { end: true },
    };
    expect(workflowSchema.safeParse(flow({ transition: both })).success).toBe(false);
    expect(
      workflowSchema.safeParse(flow({ transition: { on_complete: { end: true } } })).success,
    ).toBe(false);
  });
  it('refuses an unknown target, a forward back, an empty label and a label on another step', () => {
    const to = (yes: object) => ({
      transition: { on_label: { label: 'x', yes, no: { end: true } } },
    });
    expect(workflowSchema.safeParse(flow(to({ step: 'Nope' }))).success).toBe(false);
    expect(workflowSchema.safeParse(flow(to({ back: 'Develop' }))).success).toBe(false);
    expect(
      workflowSchema.safeParse(
        flow({ transition: { on_label: { label: ' ', yes: { end: true }, no: { end: true } } } }),
      ).success,
    ).toBe(false);
    const labelled = flow({});
    (labelled.steps[1] as any).transition = {
      on_label: { label: 'x', yes: { end: true }, no: { end: true } },
    };
    expect(workflowSchema.safeParse(labelled).success).toBe(false);
  });
  it('matches labels without regard to case and goes yes or no', () => {
    expect(hasLabel(['Needs-Scoping', 'ui'], 'needs-scoping ')).toBe(true);
    expect(hasLabel([], 'needs-scoping')).toBe(false);
    const steps = [
      {
        id: 't',
        name: 'Triage',
        transition: {
          on_label: {
            label: 'needs-scoping',
            yes: { step: 'Scope' },
            no: { end: true as const },
          },
        },
      },
      { id: 's', name: 'Scope', transition: { on_complete: { end: true as const } } },
    ];
    const state = { currentStepId: 't', loops: {}, depth: 0, loopLimit: 3, maxDepth: 8 };
    const done = { status: 'completed' as const, reason: null };
    expect(nextStep(state, steps, { ...done, label: true })).toEqual({
      kind: 'step',
      back: false,
      stepId: 's',
      loops: {},
      depth: 1,
    });
    expect(nextStep(state, steps, { ...done, label: false })).toEqual({ kind: 'end' });
  });
});

describe('renderStepPrompt', () => {
  const task = { title: 'Fix login', description: 'Users see a 500', url: null };
  it('fills the task and hand-off placeholders and leaves others alone', () => {
    expect(
      renderStepPrompt(
        '{{ task.title }}: {{task.description}} {{task.url}}|{{handoff}}|{{other}}',
        task,
        'previous answer',
        { on_complete: { end: true } },
      ),
    ).toBe('Fix login: Users see a 500 |previous answer|{{other}}');
  });

  it('appends the verdict line only for on_verdict steps', () => {
    const verdict = { on_verdict: { pass: { end: true }, fail: { end: true } } } as const;
    expect(renderStepPrompt('Review', task, '', verdict)).toBe(`Review\n\n${VERDICT_LINE}`);
  });
});

describe('rankAgents', () => {
  const agent = (id: string, active: number, lastRunAt: string | null, cap = 1) => ({
    id,
    name: id,
    cap,
    active,
    lastRunAt,
  });

  it('prefers agents under their cap, then fewest runs, then the longest idle, then id', () => {
    const ranked = rankAgents([
      agent('full', 1, null),
      agent('recent', 0, '2027-01-02T00:00:00Z'),
      agent('busy', 1, '2026-01-01T00:00:00Z', 2),
      agent('older', 0, '2027-01-01T00:00:00Z'),
      agent('b-never', 0, null),
      agent('a-never', 0, null),
    ]);
    expect(ranked.map((x) => x.id)).toEqual([
      'a-never',
      'b-never',
      'older',
      'recent',
      'busy',
      'full',
    ]);
  });

  it('names the pick: idle with no open runs, least busy otherwise', () => {
    expect(pickReason(agent('a', 0, null))).toBe('idle');
    expect(pickReason(agent('a', 2, null, 1))).toBe('least busy');
  });
});

describe('parseVerdict', () => {
  it.each([
    ['All good.\n\nVERDICT: pass', 'pass'],
    ['verdict: FAIL', 'fail'],
    ['**VERDICT: fail**', 'fail'],
    ['`VERDICT: pass`.', 'pass'],
    ['VERDICT: fail\nfixed it after all\nVERDICT: pass', 'pass'],
    ['End your reply with `VERDICT: pass` or `VERDICT: fail`.', null],
    ['VERDICT: fail. Findings 1 and 3 are fixed, but finding 2 is open.', 'fail'],
    ['**VERDICT: pass** — PR is open and green', 'pass'],
    ['VERDICT: fail; token ceiling is a placeholder', 'fail'],
    ['VERDICT: pass or fail', null],
    ['VERDICT: passing', null],
    ['VERDICT: maybe', null],
    ['No verdict here', null],
  ])('%j → %s', (text, verdict) => expect(parseVerdict(text)).toBe(verdict));
});

describe('nextStep', () => {
  const steps = [
    { id: 'd', name: 'Develop', transition: { on_complete: { step: 'QA' } } },
    {
      id: 'q',
      name: 'QA',
      transition: { on_verdict: { pass: { step: 'Review' }, fail: { back: 'Develop' } } },
    },
    { id: 'r', name: 'Review', transition: { on_complete: { end: true as const } } },
    { id: 'h', name: 'Hand', transition: { on_handoff: { end: true as const } } },
  ];
  const state = (currentStepId: string, extra: object = {}) => ({
    currentStepId,
    loops: {},
    depth: 0,
    loopLimit: 3,
    maxDepth: 8,
    ...extra,
  });
  const done = { status: 'completed' as const, reason: null };

  it('follows on_complete and on_verdict, counting hand-offs and returns', () => {
    expect(nextStep(state('d'), steps, done)).toEqual({
      kind: 'step',
      back: false,
      stepId: 'q',
      loops: {},
      depth: 1,
    });
    expect(nextStep(state('q', { depth: 1 }), steps, { ...done, verdict: 'pass' })).toMatchObject({
      kind: 'step',
      stepId: 'r',
      depth: 2,
    });
    expect(
      nextStep(state('q', { loops: { Develop: 1 } }), steps, { ...done, verdict: 'fail' }),
    ).toMatchObject({ kind: 'step', back: true, stepId: 'd', loops: { Develop: 2 } });
    expect(nextStep(state('r'), steps, done)).toEqual({ kind: 'end' });
  });

  it('escalates the 4th return with loop limit 3 and names the step to try again', () => {
    expect(
      nextStep(state('q', { loops: { Develop: 3 } }), steps, { ...done, verdict: 'fail' }),
    ).toMatchObject({ kind: 'escalate', reason: 'loop_limit', stepId: 'd', loops: { Develop: 4 } });
  });

  it('escalates on the same step for an escalate target, keeping the counters (#78)', () => {
    const dev = [
      {
        id: 'd',
        name: 'Develop',
        transition: { on_verdict: { pass: { step: 'QA' }, fail: { escalate: true as const } } },
      },
      { id: 'q', name: 'QA', transition: { on_complete: { end: true as const } } },
    ];
    const at = state('d', { loops: { Develop: 1 }, depth: 2 });
    expect(nextStep(at, dev, { ...done, verdict: 'fail' })).toEqual({
      kind: 'escalate',
      reason: 'agent_declined',
      stepId: 'd',
      loops: { Develop: 1 },
      depth: 2,
    });
    expect(nextStep(at, dev, { ...done, verdict: 'pass' })).toMatchObject({
      kind: 'step',
      stepId: 'q',
    });
    expect(
      workflowSchema.safeParse({
        name: 'E',
        projectId,
        steps: dev.map((x) => step(x.name, x.transition)),
      }).success,
    ).toBe(true);
  });

  it('escalates the hand-off above max depth', () => {
    expect(nextStep(state('d', { depth: 3, maxDepth: 4 }), steps, done)).toMatchObject({
      kind: 'step',
      depth: 4,
    });
    expect(nextStep(state('d', { depth: 4, maxDepth: 4 }), steps, done)).toMatchObject({
      kind: 'escalate',
      reason: 'max_depth',
      stepId: 'q',
      depth: 5,
    });
  });

  it('escalates on the same step when a verdict or a usable transition is missing', () => {
    expect(nextStep(state('q'), steps, { ...done, verdict: null })).toMatchObject({
      kind: 'escalate',
      reason: 'step_failed',
      stepId: 'q',
      error: expect.stringMatching(/VERDICT/),
    });
    expect(nextStep(state('h'), steps, done)).toMatchObject({ kind: 'escalate', stepId: 'h' });
  });

  it.each([
    ['failed', null, { kind: 'wait', reason: 'step_failed' }],
    ['interrupted', null, { kind: 'wait', reason: 'interrupted' }],
    ['cancelled', 'budget', { kind: 'wait', reason: 'budget' }],
    ['cancelled', null, { kind: 'cancel' }],
  ] as const)('maps a %s run (reason %s) without advancing', (status, reason, next) => {
    expect(nextStep(state('d'), steps, { status, reason })).toEqual(next);
  });

  it('throws for a step that is not in the workflow', () => {
    expect(() => nextStep(state('x'), steps, done)).toThrow(/not found/);
  });

  it('follows on_handoff only after a recorded hand-off (#47)', () => {
    expect(nextStep(state('h'), steps, { ...done, handoff: {} })).toEqual({ kind: 'end' });
    // A step without on_handoff keeps its usual transition.
    expect(nextStep(state('d'), steps, { ...done, handoff: {} })).toMatchObject({ stepId: 'q' });
  });

  it('takes the hand-off toStep only when the step already has that target', () => {
    expect(
      nextStep(state('q'), steps, { ...done, verdict: null, handoff: { toStep: 'Develop' } }),
    ).toMatchObject({ kind: 'step', back: true, stepId: 'd', loops: { Develop: 1 } });
    expect(nextStep(state('d'), steps, { ...done, handoff: { toStep: 'Review' } })).toMatchObject({
      kind: 'escalate',
      reason: 'step_failed',
      stepId: 'd',
      error: expect.stringMatching(/cannot go to/),
    });
  });
});

describe('parseDependsOn', () => {
  it('reads every Depends on line, deduplicated and in order', () => {
    const body = 'Intro #99\n\nDepends on #12, #13\n- depends on: #13 and #4\n> **Depends on** #12';
    expect(parseDependsOn(body)).toEqual(['#12', '#13', '#4']);
  });
  it('ignores refs outside a Depends on line and lines that only mention it', () => {
    expect(parseDependsOn('Fixes #3\nThis depends on #5\nDepends on nothing')).toEqual([]);
    expect(parseDependsOn('')).toEqual([]);
  });
});

describe('findCycle', () => {
  const edges = [
    ['a', 'b'],
    ['b', 'c'],
    ['x', 'y'],
  ] as const;
  it('returns the cycle a new edge would close', () => {
    expect(findCycle(edges, 'c', 'a')).toEqual(['c', 'a', 'b', 'c']);
    expect(findCycle(edges, 'b', 'a')).toEqual(['b', 'a', 'b']);
    expect(findCycle(edges, 'a', 'a')).toEqual(['a', 'a']);
  });
  it('returns null for an acyclic edge, also across a diamond', () => {
    expect(findCycle(edges, 'a', 'c')).toBeNull();
    expect(findCycle(edges, 'c', 'x')).toBeNull();
    expect(findCycle([...edges, ['a', 'c'], ['c', 'd']], 'd', 'x')).toBeNull();
  });
});

describe('the automatic hand-off limit (#215)', () => {
  const flow = [
    {
      id: 't',
      name: 'Triage',
      transition: {
        on_label: { label: 'needs-scoping', yes: { step: 'Scope' }, no: { step: 'Develop' } },
      },
    },
    { id: 's', name: 'Scope', transition: { on_complete: { step: 'Develop' } } },
    { id: 'd', name: 'Develop', transition: { on_complete: { step: 'Review' } } },
    {
      id: 'r',
      name: 'Review',
      transition: { on_verdict: { pass: { step: 'Merge' }, fail: { back: 'Develop' } } },
    },
    { id: 'm', name: 'Merge', transition: { on_complete: { end: true as const } } },
  ];
  const at = (currentStepId: string, depth: number, extra: object = {}) => ({
    currentStepId,
    loops: {},
    depth,
    loopLimit: 1,
    maxDepth: null,
    ...extra,
  });
  const pass = { status: 'completed' as const, reason: null, verdict: 'pass' as const };

  it('counts the longest way forward and the rounds the loop limit allows', () => {
    expect(handoffsNeeded(flow, 1)).toBe(6);
    expect(handoffsNeeded(flow, 3)).toBe(10);
    expect(handoffsNeeded([flow[4]!], 3)).toBe(0);
    // A step nothing leads to does not count.
    expect(
      handoffsNeeded([flow[4]!, { name: 'X', transition: { on_complete: { back: 'X' } } }], 3),
    ).toBe(0);
  });

  it('warns only about a limit set by hand that is too low', () => {
    expect(handoffsShort(flow, 1, 3)).toBe(6);
    expect(handoffsShort(flow, 1, 6)).toBeNull();
    expect(handoffsShort(flow, 1, null)).toBeNull();
  });

  it('never cuts the way to the end, also after a round a person added', () => {
    expect(nextStep(at('r', 5, { loops: { Develop: 1 } }), flow, pass)).toMatchObject({
      kind: 'step',
      stepId: 'm',
      depth: 6,
    });
    expect(nextStep(at('r', 7, { loops: { Develop: 2 } }), flow, pass)).toMatchObject({
      kind: 'step',
      depth: 8,
    });
    expect(nextStep(at('r', 3, { maxDepth: 3 }), flow, pass)).toMatchObject({
      kind: 'escalate',
      reason: 'max_depth',
    });
  });

  it('still ends a circle of plain step routes, which the loop limit does not count', () => {
    const circle = [
      { id: 'a', name: 'A', transition: { on_complete: { step: 'B' } } },
      { id: 'b', name: 'B', transition: { on_complete: { step: 'A' } } },
    ];
    expect(handoffsNeeded(circle, 3)).toBe(7);
    expect(
      nextStep(at('a', 7, { loopLimit: 3 }), circle, { status: 'completed', reason: null }),
    ).toMatchObject({ kind: 'escalate', reason: 'max_depth' });
  });
});
