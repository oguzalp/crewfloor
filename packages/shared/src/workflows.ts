import { z } from 'zod';
import { credentialCarrierSchema } from './sealed';
import { taskStatusSchema } from './task-sources';
import { feedbackRequestSchema } from './merge-feedback';
import { CHANGE_REQUEST_URL_PATTERN, codeHostSchema } from './code-host';

/** What a step asks of its agent unless someone writes more. */
export const WORK_PROMPT = 'Work on {{task.title}}:\n\n{{task.description}}';

const stepName = z.string().trim().min(1).max(60);

/**
 * Where a transition goes: a later step, back to an earlier one, the end of the workflow, or a
 * human (#78: the instance escalates on the same step, so "Try again" re-runs it).
 */
export const targetSchema = z.union(
  [
    z.object({ step: stepName }).strict(),
    z.object({ back: stepName }).strict(),
    z.object({ end: z.literal(true) }).strict(),
    z.object({ escalate: z.literal(true) }).strict(),
  ],
  { error: 'Choose where this goes' },
);
export type Target = z.infer<typeof targetSchema>;

/**
 * #106: how a step reports its work. Only the status routes the workflow: `success` = the step's
 * job is done, `failed` = the work was judged and is not good enough, `blocked` = the agent cannot
 * go on without something only a person can give. Run crashes and limits are run states, never this.
 */
export const outcomeSchema = z.enum(['success', 'failed', 'blocked']);
export type Outcome = z.infer<typeof outcomeSchema>;
export const reportListNames = ['warnings', 'assumptions', 'questions'] as const;
export type ReportListName = (typeof reportListNames)[number];
/** What a successful step may wait for a person on: its report's lists, or its files (#159). */
export const reviewNames = [...reportListNames, 'deliverables'] as const;
export type ReviewName = (typeof reviewNames)[number];

const word = z.string().trim().min(1, 'Write a word').max(40);
const words = z.array(word).min(1).max(10);
/** The words a reply's last `<marker>: <word>` line may use, per status (#106). */
export const outcomeWordsSchema = z
  .object({
    marker: z
      .string()
      .trim()
      .regex(/^[A-Za-z][A-Za-z _-]{0,29}$/, 'Use letters, spaces, - or _ (up to 30)')
      .optional(),
    success: words.optional(),
    failed: words.optional(),
    blocked: words.optional(),
  })
  .strict();
export type OutcomeWords = z.infer<typeof outcomeWordsSchema>;

export const DEFAULT_OUTCOME_WORDS = {
  marker: 'STATUS',
  success: ['success', 'pass', 'passed', 'approved', 'lgtm'],
  failed: ['failed', 'fail', 'changes requested', 'rejected'],
  blocked: ['blocked', 'needs info'],
} as const satisfies Required<OutcomeWords>;

/** #10: what a step's reported tests must show before a successful step goes on. */
export const requireTestsSchema = z
  .object({
    min_coverage: z.number().min(0).max(100).optional(),
    allow_failed: z.boolean().optional(),
    suites: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  })
  .strict();
export type RequireTests = z.infer<typeof requireTestsSchema>;
/** One suite as a run reported it (`report_tests`), the part a gate reads. */
export type TestSuiteResult = {
  suite: string;
  passed: number;
  failed: number;
  skipped: number;
  coverage: number | null;
};

/** #10: why the reported tests do not meet the gate, or null when they do. */
export function testsGateFailure(gate: RequireTests, tests: readonly TestSuiteResult[]) {
  if (!tests.length) return 'The step reported no test results (report_tests)';
  const named = (gate.suites ?? []).filter(
    (name) => !tests.some((t) => t.suite.toLowerCase() === name.toLowerCase()),
  );
  if (named.length) return `No test results for ${named.map((n) => `"${n}"`).join(', ')}`;
  const failing = tests.filter((t) => t.failed > 0);
  if (failing.length && !gate.allow_failed)
    return `Tests failed: ${failing.map((t) => `${t.suite} (${t.failed})`).join(', ')}`;
  if (gate.min_coverage !== undefined) {
    const low = tests.filter((t) => t.coverage === null || t.coverage < gate.min_coverage!);
    if (low.length)
      return `Coverage under ${gate.min_coverage}%: ${low
        .map((t) => `${t.suite} (${t.coverage === null ? 'not reported' : `${t.coverage}%`})`)
        .join(', ')}`;
  }
  return null;
}

// `on_handoff` applies when the step run called the platform `handoff` tool (#47).
export const transitionSchema = z
  .object({
    on_complete: targetSchema.optional(),
    // Before #106; still read: `pass` = success, `fail` = failed, and `blocked` escalates.
    on_verdict: z.object({ pass: targetSchema, fail: targetSchema }).strict().optional(),
    // #106: where each reported status goes; `blocked` escalates when it has no target.
    on_outcome: z
      .object({
        success: targetSchema,
        failed: targetSchema,
        blocked: targetSchema.optional(),
        words: outcomeWordsSchema.optional(),
      })
      .strict()
      .optional(),
    // #106: a successful report with any of these lists waits for a person before it goes on.
    // #159: `deliverables` waits until every file the step added is approved.
    review_if: z.array(z.enum(reviewNames)).max(reviewNames.length).optional(),
    // #10: a step that would go on with success needs the run's `report_tests` results to pass.
    require_tests: requireTestsSchema.optional(),
    on_handoff: targetSchema.optional(),
    // #178: only on a `merge_gate` step: where the task goes when the pull request itself needs
    // work (a red check, review comments, a conflict). Without it the workflow stops with a card.
    on_needs_work: targetSchema.optional(),
    // #27: only on a `branch` step; `yes` when the task has the label (case-insensitive).
    on_label: z
      .object({
        label: z.string().trim().min(1, 'Name the label').max(100),
        yes: targetSchema,
        no: targetSchema,
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (t) => t.on_complete || t.on_verdict || t.on_outcome || t.on_handoff || t.on_label,
    'A step needs a transition',
  )
  .refine((t) => !(t.on_verdict && t.on_outcome), 'Use either a verdict or a status, not both');
export type Transition = z.infer<typeof transitionSchema>;

/** #139: one branch of a parallel step: who runs it and what it is asked. */
export const branchSchema = z
  .object({
    name: stepName,
    targetKind: z.enum(['agent', 'role']),
    target: z.string().trim().min(1, 'Choose who runs this branch').max(100),
    promptTemplate: z.string().trim().min(1, 'Write a prompt').max(30000),
  })
  .strict();
export type WorkflowBranch = z.infer<typeof branchSchema>;
export const MIN_BRANCHES = 2;
export const MAX_BRANCHES = 5;

export const workflowStepSchema = z.object({
  name: stepName,
  // `merge_gate` merges the task's pull request under the project's merge policy (#49); it runs
  // no agent, so its target and prompt are unused. `branch` (#27) runs nothing either: it goes to
  // `on_label.yes` or `.no` by the task's labels at the moment it is reached. `parallel` (#139)
  // runs its `branches` at once and goes on when every branch has ended. `open_pr` (#279) pushes
  // the branch of the steps before it and opens its pull request, without an agent.
  targetKind: z.enum(['agent', 'role', 'open_pr', 'merge_gate', 'branch', 'parallel']),
  // An agent id for 'agent', a role name for 'role'.
  target: z.string().trim().min(1, 'Choose who runs this step').max(100),
  promptTemplate: z.string().trim().max(30000),
  transition: transitionSchema,
  approvalBefore: z.boolean().default(false),
  // #139: only on a `parallel` step.
  branches: z.array(branchSchema).max(MAX_BRANCHES).nullable().optional(),
  // #133: an existing step's id, so a save matches it by id and a rename keeps its history.
  id: z.guid().optional(),
  // #133: where the step sits on the diagram; null or absent = the computed layout.
  canvas: z
    .object({ x: z.number().finite(), y: z.number().finite() })
    .strict()
    .nullable()
    .optional(),
});
export type WorkflowStep = z.infer<typeof workflowStepSchema>;

/** NULL trigger = started through the API only. */
export const workflowTriggerSchema = z
  .object({ status: taskStatusSchema, sourceId: z.guid().optional() })
  .strict();

const targetsOf = (t: Transition) =>
  [
    t.on_complete,
    t.on_verdict?.pass,
    t.on_verdict?.fail,
    t.on_outcome?.success,
    t.on_outcome?.failed,
    t.on_outcome?.blocked,
    t.on_handoff,
    t.on_needs_work,
    t.on_label?.yes,
    t.on_label?.no,
  ].filter((x): x is Target => !!x);
/** The step a target names; null for the end and a person. */
export const targetName = (x: Target) => ('step' in x ? x.step : 'back' in x ? x.back : null);
const targetNames = (t: Transition) =>
  targetsOf(t).flatMap((x) => (targetName(x) === null ? [] : [targetName(x)!]));

export const workflowSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    projectId: z.guid(),
    trigger: workflowTriggerSchema.nullable().default(null),
    enabled: z.boolean().default(false),
    loopLimit: z.number().int().min(1).max(10).default(3),
    // #215: null = worked out from the steps and the loop limit (handoffsNeeded).
    maxDepth: z.number().int().min(1).max(50).nullable().default(null),
    // An autonomous loop: steps decide instead of asking, and `ask` permissions are refused.
    unattended: z.boolean().default(false),
    // #109: an unattended step that has this many actions refused stops as `blocked`.
    maxDenials: z.number().int().min(1).max(50).default(5),
    // #111: what an unattended Claude step does with an `ask`: refuse it, or let auto mode decide.
    permissionReview: z.enum(['deny', 'auto']).default('deny'),
    steps: z.array(workflowStepSchema).min(1).max(20),
  })
  .superRefine((w, c) => {
    const names = w.steps.map((s) => s.name);
    if (new Set(names).size !== names.length)
      c.addIssue({ code: 'custom', path: ['steps'], message: 'Step names must be unique' });
    const ids = w.steps.flatMap((s) => (s.id ? [s.id] : []));
    if (new Set(ids).size !== ids.length)
      c.addIssue({ code: 'custom', path: ['steps'], message: 'Step ids must be unique' });
    w.steps.forEach((s, i) => {
      const branch = s.targetKind === 'branch';
      const { on_label, ...others } = s.transition;
      if (branch && (!on_label || Object.values(others).some(Boolean) || s.approvalBefore))
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'transition'],
          message: 'A branch step goes only by its label',
        });
      if (!branch && on_label)
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'transition'],
          message: 'Only a branch step goes by a label',
        });
      if (s.targetKind === 'parallel') parallelIssues(s).forEach((x) => c.addIssue(at(i, x)));
      else if (s.branches?.length)
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'branches'],
          message: 'Only a parallel step has branches',
        });
      if (
        !['open_pr', 'merge_gate', 'parallel'].includes(s.targetKind) &&
        !branch &&
        !s.promptTemplate
      )
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'promptTemplate'],
          message: 'Write a prompt',
        });
      if (
        s.targetKind === 'merge_gate' &&
        (s.approvalBefore ||
          owesReport(s.transition) ||
          s.transition.review_if?.length ||
          s.transition.require_tests)
      )
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'targetKind'],
          message: 'A merge step asks by the merge policy and has no verdict',
        });
      if (s.targetKind === 'open_pr') {
        const { on_complete, ...other } = s.transition;
        if (!on_complete || Object.values(other).some(Boolean) || s.approvalBefore)
          c.addIssue({
            code: 'custom',
            path: ['steps', i, 'targetKind'],
            message: 'A step that opens the pull request only completes',
          });
      }
      const work = s.transition.on_needs_work;
      if (work && (s.targetKind !== 'merge_gate' || targetName(work) === null))
        c.addIssue({
          code: 'custom',
          path: ['steps', i, 'transition'],
          message:
            s.targetKind === 'merge_gate'
              ? 'A pull request that needs work goes to a step'
              : 'Only a merge step sends a pull request back',
        });
      if (s.targetKind === 'agent' && !z.guid().safeParse(s.target).success)
        c.addIssue({ code: 'custom', path: ['steps', i, 'target'], message: 'Use an agent id' });
      for (const name of targetNames(s.transition))
        if (!names.includes(name))
          c.addIssue({
            code: 'custom',
            path: ['steps', i, 'transition'],
            message: `Unknown step "${name}"`,
          });
      // A `back` counts a loop; going forward that way would burn the loop limit for nothing.
      for (const t of targetsOf(s.transition))
        if ('back' in t && names.indexOf(t.back) > i)
          c.addIssue({
            code: 'custom',
            path: ['steps', i, 'transition'],
            message: `"${t.back}" comes later; go back only to this or an earlier step`,
          });
    });
  });
export type WorkflowInput = z.infer<typeof workflowSchema>;

type StepIssue = { path: (string | number)[]; message: string };
const at = (i: number, x: StepIssue) => ({
  code: 'custom' as const,
  path: ['steps', i, ...x.path],
  message: x.message,
});

/** #139: what a parallel step may not be: too few or many branches, or a transition it can't follow. */
function parallelIssues(s: WorkflowStep): StepIssue[] {
  const issues: StepIssue[] = [];
  const branches = s.branches ?? [];
  if (branches.length < MIN_BRANCHES)
    issues.push({ path: ['branches'], message: `Add at least ${MIN_BRANCHES} branches` });
  const names = branches.map((b) => b.name.toLowerCase());
  if (new Set(names).size !== names.length)
    issues.push({ path: ['branches'], message: 'Branch names must be unique' });
  branches.forEach((b, j) => {
    if (b.targetKind === 'agent' && !z.guid().safeParse(b.target).success)
      issues.push({ path: ['branches', j, 'target'], message: 'Use an agent id' });
  });
  const t = s.transition;
  if (t.on_handoff || t.on_label || t.on_verdict || t.require_tests)
    issues.push({
      path: ['transition'],
      message: 'A parallel step goes on by its joined status, or when it completes',
    });
  return issues;
}

/**
 * #139: the status of a parallel step from its branches' statuses: any `blocked` wins, then any
 * `failed`, else `success`. Null when a branch reported none.
 */
export function joinOutcome(statuses: readonly (Outcome | null)[]): Outcome | null {
  if (statuses.some((x) => x === null)) return null;
  if (statuses.includes('blocked')) return 'blocked';
  return statuses.includes('failed') ? 'failed' : 'success';
}

/** #139: what one branch hands on is cut at this many characters, like one step's answer. */
export const BRANCH_HANDOFF_MAX = 3000;

/** #139: the next step's `{{handoff}}` after a parallel step: each branch under its own heading. */
export function joinHandoff(parts: readonly { branch: string; text: string }[]) {
  return parts
    .map(({ branch, text }) => {
      const body = text.trim() || '(no reply)';
      const cut = body.length > BRANCH_HANDOFF_MAX ? body.slice(0, BRANCH_HANDOFF_MAX) + '…' : body;
      return `### ${branch}\n${cut}`;
    })
    .join('\n\n');
}

export const VERDICT_LINE = 'End your reply with `VERDICT: pass` or `VERDICT: fail`.';

/** #106: whether the step routes by a reported status (or, before #106, a verdict). */
export const owesReport = (t: Transition) => !!(t.on_outcome || t.on_verdict);

/** The step's words, defaults filled; a custom marker is read next to STATUS and VERDICT. */
export function outcomeWords(t: Transition) {
  const w = t.on_outcome?.words ?? {};
  return {
    marker: w.marker ?? DEFAULT_OUTCOME_WORDS.marker,
    success: w.success ?? [...DEFAULT_OUTCOME_WORDS.success],
    failed: w.failed ?? [...DEFAULT_OUTCOME_WORDS.failed],
    blocked: w.blocked ?? [...DEFAULT_OUTCOME_WORDS.blocked],
  };
}

/**
 * The instruction a reporting step's prompt ends with: the `handoff` tool first, a status line as
 * the fallback. Steps saved before #106 keep their VERDICT line.
 */
export function reportLine(t: Transition) {
  if (t.on_verdict) return VERDICT_LINE;
  const w = outcomeWords(t);
  const line = (x: string) => `\`${w.marker}: ${x}\``;
  return (
    'When you finish, report this step: call the `handoff` tool once with `status` ' +
    '(`success` when the work is done, `failed` when it is judged not good enough, `blocked` ' +
    'only when it cannot go on without a person), a short `summary`, and any `warnings`, ' +
    '`assumptions` (choices you made instead of asking) and `questions` you still have. If you ' +
    `cannot call the tool, end your reply with one line: ${line(w.success[0]!)}, ` +
    `${line(w.failed[0]!)} or ${line(w.blocked[0]!)}.`
  );
}

/** A step's prompt: the template's placeholders filled, plus the report line for reporting steps. */
export function renderStepPrompt(
  template: string,
  task: { title: string; description: string; url: string | null },
  handoff: string,
  transition: Transition,
) {
  const values: Record<string, string> = {
    'task.title': task.title,
    'task.description': task.description,
    'task.url': task.url ?? '',
    handoff,
  };
  const text = template.replace(
    /\{\{\s*(task\.title|task\.description|task\.url|handoff)\s*\}\}/g,
    (_, k: string) => values[k],
  );
  return owesReport(transition) ? `${text}\n\n${reportLine(transition)}` : text;
}

export type AgentCandidate = {
  id: string;
  name: string;
  cap: number;
  active: number;
  lastRunAt: Date | string | null;
};
export type AgentPick = 'fixed' | 'idle' | 'least busy';

/**
 * Role pick order: under its cap first, then fewest non-terminal runs, then the one that waited
 * longest since its last run (never run first), then id so the order is stable.
 */
export function rankAgents<T extends AgentCandidate>(candidates: T[]): T[] {
  const time = (x: T['lastRunAt']) => (x === null ? -Infinity : new Date(x).getTime());
  return [...candidates].sort(
    (a, b) =>
      Number(a.active >= a.cap) - Number(b.active >= b.cap) ||
      a.active - b.active ||
      time(a.lastRunAt) - time(b.lastRunAt) ||
      a.id.localeCompare(b.id),
  );
}

export const pickReason = (agent: AgentCandidate): AgentPick =>
  agent.active === 0 ? 'idle' : 'least busy';

export type Verdict = 'pass' | 'fail';

/** The last line that reads `VERDICT: pass|fail` (markdown emphasis allowed); null when none. */
export function parseVerdict(text: string): Verdict | null {
  // The verdict may close its line, or be followed by a reason after punctuation
  // ("VERDICT: fail. Finding 2 is open"), as agents often write it.
  const lines = text.matchAll(
    /^[\s>*_`]*verdict[\s*_`]*:[\s*_`]*(pass|fail)\b[*_`]*(?:[\s.!]*$|\s*[.:;,(—–-]\s.*$)/gim,
  );
  const last = [...lines].at(-1)?.[1]?.toLowerCase();
  return last === 'pass' || last === 'fail' ? last : null;
}

const escapeRegex = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (x: string) =>
  x
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

/**
 * #106: the status of the last `<marker>: <word>` line (markdown emphasis allowed, a reason may
 * follow after punctuation). The markers read are the step's own, STATUS and VERDICT; null when
 * no line names one of the step's words.
 */
export function parseOutcome(text: string, t: Transition | null = null): Outcome | null {
  const w = t ? outcomeWords(t) : outcomeWords({ on_complete: { end: true } });
  const markers = [...new Set([w.marker, 'STATUS', 'VERDICT'].map(norm))];
  const byWord = new Map<string, Outcome>();
  for (const status of outcomeSchema.options)
    for (const x of w[status]) if (!byWord.has(norm(x))) byWord.set(norm(x), status);
  const flex = (x: string) => x.split(' ').map(escapeRegex).join('[\\s_-]+');
  const wordAlt = [...byWord.keys()]
    .sort((a, b) => b.length - a.length)
    .map(flex)
    .join('|');
  const markerAlt = markers.map(flex).join('|');
  const pattern = new RegExp(
    `^[\\s>*_\`]*(?:${markerAlt})[\\s*_\`]*:[\\s*_\`]*(${wordAlt})(?![\\w])[*_\`]*(?:[\\s.!]*$|\\s*[.:;,(—–-]\\s.*$)`,
    'gim',
  );
  const last = [...text.matchAll(pattern)].at(-1)?.[1];
  return last ? (byWord.get(norm(last)) ?? null) : null;
}

/** #106: a `pass`/`fail` verdict as a status, and back (metrics and old rows read verdicts). */
export const outcomeOfVerdict = (v: Verdict | null | undefined): Outcome | null =>
  v === 'pass' ? 'success' : v === 'fail' ? 'failed' : null;
export const verdictOfOutcome = (o: Outcome | null | undefined): Verdict | null =>
  o === 'success' ? 'pass' : o === 'failed' ? 'fail' : null;

/**
 * #106: the bullet items under a `Warnings`, `Assumptions` or `Questions` heading of a reply
 * (markdown heading, bold or a plain line ending in a colon), for steps that report in text.
 */
export function parseReportList(text: string, name: ReportListName): string[] {
  const lines = text.split(/\r?\n/);
  const heading = new RegExp(`^\\s*(?:#{1,6}\\s*)?[*_]*${name}[*_]*\\s*:?[*_]*\\s*$`, 'i');
  let start = -1;
  lines.forEach((l, i) => {
    if (heading.test(l)) start = i;
  });
  if (start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) items.push(item[1]!.trim().slice(0, 500));
    else if (line.trim() === '' && !items.length) continue;
    else break;
    if (items.length >= 20) break;
  }
  return items;
}

/**
 * `#n` refs of every `Depends on #12, #13` line (also `Blocked by` and `Requires`, #106),
 * case-insensitive, deduplicated, in order.
 */
export function parseDependsOn(body: string): string[] {
  const lines = body.matchAll(/^[\s>*_-]*(?:depends\s+on|blocked\s+by|requires)[\s*_]*:?(.*)$/gim);
  const refs = [...lines].flatMap((line) => [...line[1].matchAll(/#(\d+)\b/g)].map((m) => m[0]));
  return [...new Set(refs)];
}

/**
 * The cycle that a new edge `from → to` (from depends on to) would close, as
 * `[from, to, …, from]`; null when there is none. `edges` are the existing `[task, dependsOn]` pairs.
 */
export function findCycle(
  edges: readonly (readonly [string, string])[],
  from: string,
  to: string,
): string[] | null {
  if (from === to) return [from, from];
  const next = new Map<string, string[]>();
  for (const [a, b] of edges) next.set(a, [...(next.get(a) ?? []), b]);
  // Depth-first from `to`; reaching `from` closes the cycle.
  const seen = new Set<string>();
  const walk = (node: string, path: string[]): string[] | null => {
    if (node === from) return path;
    if (seen.has(node)) return null;
    seen.add(node);
    for (const n of next.get(node) ?? []) {
      const found = walk(n, [...path, n]);
      if (found) return found;
    }
    return null;
  };
  return walk(to, [from, to]);
}

/** #27: whether a task's labels include `label`, ignoring case and surrounding spaces. */
export const hasLabel = (labels: readonly string[], label: string) =>
  labels.some((l) => l.trim().toLowerCase() === label.trim().toLowerCase());

export type FlowStep = { id: string; name: string; transition: Transition };
export type FlowState = {
  currentStepId: string;
  loops: Record<string, number>;
  depth: number;
  loopLimit: number;
  // #215: null = handoffsNeeded().
  maxDepth: number | null;
};
export type StepOutcome = {
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  reason: string | null;
  verdict?: Verdict | null;
  // #106: the reported status; a `verdict` alone counts as its status.
  outcome?: Outcome | null;
  // Recorded by the platform `handoff` tool; `toStep` must be a target this step already has.
  handoff?: { toStep?: string } | null;
  // #27: a branch step's result, whether the task has its label.
  label?: boolean;
  // #10: the run's `report_tests` results, read by `require_tests`.
  tests?: readonly TestSuiteResult[];
  // #178: a merge run that stopped because of the pull request itself, and why in one line.
  needsWork?: string | null;
  // #178: a person sent it back, so the limits that only guard an unattended loop do not apply.
  sentBack?: boolean;
};
type Counters = { stepId: string; loops: Record<string, number>; depth: number };
export type NextStep =
  | ({ kind: 'step'; back: boolean } & Counters)
  | { kind: 'end' }
  | ({
      kind: 'escalate';
      reason:
        | 'loop_limit'
        | 'max_depth'
        | 'step_failed'
        | 'agent_declined'
        | 'agent_blocked'
        | 'tests_gate';
      error?: string;
    } & Counters)
  | { kind: 'wait'; reason: 'step_failed' | 'budget' | 'interrupted' }
  | { kind: 'cancel' };

/**
 * Where an instance goes after its step run ended. Pure: the caller loads, locks and writes.
 * Failed and interrupted runs wait for a human (never replayed); a `back` above the loop limit
 * or a hand-off above the max depth escalates. `steps` come in workflow order. An escalation names the step "Try again" runs.
 */
export function nextStep(state: FlowState, steps: FlowStep[], outcome: StepOutcome): NextStep {
  if (outcome.status === 'interrupted') return { kind: 'wait', reason: 'interrupted' };
  if (outcome.status === 'cancelled')
    return outcome.reason === 'budget' ? { kind: 'wait', reason: 'budget' } : { kind: 'cancel' };
  const find = (pick: (s: FlowStep) => boolean, what: string) => {
    const found = steps.find(pick);
    if (!found) throw new Error(`Workflow step "${what}" not found`);
    return found;
  };
  const { transition } = find((s) => s.id === state.currentStepId, state.currentStepId);
  const work = outcome.status === 'failed' && outcome.needsWork ? transition.on_needs_work : null;
  if (outcome.status === 'failed' && !work) return { kind: 'wait', reason: 'step_failed' };
  const stay = (error: string): NextStep => ({
    kind: 'escalate',
    reason: 'step_failed',
    error,
    stepId: state.currentStepId,
    loops: state.loops,
    depth: state.depth,
  });
  // #109: a blocked report (the agent's, or the runner's after too many refused actions) never
  // moves on: a step without an On blocked route asks a person, whatever its transition kind.
  if (outcome.outcome === 'blocked' && !transition.on_outcome?.blocked)
    return {
      kind: 'escalate',
      reason: 'agent_blocked',
      stepId: state.currentStepId,
      loops: state.loops,
      depth: state.depth,
    };
  let target: Target;
  const gateFailure = () =>
    transition.require_tests && outcome.status === 'completed'
      ? testsGateFailure(transition.require_tests, outcome.tests ?? [])
      : null;
  const testsEscalation = (error: string): NextStep => ({
    kind: 'escalate',
    reason: 'tests_gate',
    error,
    stepId: state.currentStepId,
    loops: state.loops,
    depth: state.depth,
  });
  const toStep = outcome.handoff?.toStep;
  if (work) target = work;
  else if (transition.on_label) {
    target = outcome.label ? transition.on_label.yes : transition.on_label.no;
  } else if (toStep) {
    const named = targetsOf(transition).find((t) => targetName(t) === toStep);
    if (!named) return stay(`The hand-off names step "${toStep}", which this step cannot go to`);
    target = named;
  } else if (outcome.handoff && transition.on_handoff) target = transition.on_handoff;
  else if (transition.on_outcome || transition.on_verdict) {
    const status = outcome.outcome ?? outcomeOfVerdict(outcome.verdict);
    if (!status) {
      if (transition.on_verdict) return stay('The answer has no VERDICT line');
      const w = outcomeWords(transition);
      return stay(
        `The step ended without a status: no handoff status and no "${w.marker}: …" line ` +
          `(${[...w.success, ...w.failed, ...w.blocked].join(', ')})`,
      );
    }
    // #10: a success whose tests miss the gate takes the failed route, so the fix loop runs.
    const gate = status === 'success' ? gateFailure() : null;
    const chosen = gate
      ? (transition.on_outcome?.failed ?? transition.on_verdict?.fail)
      : status === 'blocked'
        ? transition.on_outcome?.blocked
        : transition.on_outcome
          ? transition.on_outcome[status]
          : transition.on_verdict![verdictOfOutcome(status)!];
    if (gate && !chosen) return testsEscalation(gate);
    if (!chosen)
      return {
        kind: 'escalate',
        reason: 'agent_blocked',
        stepId: state.currentStepId,
        loops: state.loops,
        depth: state.depth,
      };
    target = chosen;
  } else if (transition.on_complete) {
    const gate = gateFailure();
    if (gate) return testsEscalation(gate);
    target = transition.on_complete;
  } else return stay('The step has no transition for a completed run');
  if ('end' in target) return { kind: 'end' };
  if ('escalate' in target)
    return {
      kind: 'escalate',
      reason: 'agent_declined',
      stepId: state.currentStepId,
      loops: state.loops,
      depth: state.depth,
    };
  const back = 'back' in target;
  const name = targetName(target)!;
  const to = find((s) => s.name === name, name);
  const loops = back ? { ...state.loops, [name]: (state.loops[name] ?? 0) + 1 } : state.loops;
  const depth = state.depth + 1;
  const counters = { stepId: to.id, loops, depth };
  const error = work ? { error: `The last pull request check: ${outcome.needsWork}` } : {};
  if (back && loops[name] > state.loopLimit && !outcome.sentBack)
    return { kind: 'escalate', reason: 'loop_limit', ...error, ...counters };
  const maxDepth = state.maxDepth ?? handoffsNeeded(steps, state.loopLimit, loops);
  if (depth > maxDepth && !outcome.sentBack)
    return { kind: 'escalate', reason: 'max_depth', ...error, ...counters };
  return { kind: 'step', back, ...counters };
}

/**
 * #215: the most hand-offs a task can take when every step is gone back to as often as the loop
 * limit allows: the longest way forward, plus for each such step the longest round back to it.
 * `loops` = the rounds a task already took; a person may have sent it back above the limit.
 */
export function handoffsNeeded(
  steps: readonly Pick<WorkflowStep, 'name' | 'transition'>[],
  loopLimit: number,
  loops: Record<string, number> = {},
) {
  const index = new Map(steps.map((s, i) => [s.name, i]));
  const routes = steps.map((s) =>
    targetNames(s.transition).flatMap((name) => index.get(name) ?? []),
  );
  const reached = new Set([0]);
  for (const i of reached) routes[i]?.forEach((to) => reached.add(to));
  // How many hand-offs it takes at most to come this far without going back.
  const level = steps.map(() => 0);
  const rounds = new Map<number, number>();
  steps.forEach((_, i) => {
    if (!reached.has(i)) return;
    for (const to of routes[i]!) if (to > i) level[to] = Math.max(level[to]!, level[i]! + 1);
  });
  // A route to this or an earlier step is a round, also one that does not count for the loop limit.
  for (const i of reached)
    for (const to of routes[i] ?? [])
      if (to <= i) rounds.set(to, Math.max(rounds.get(to) ?? 0, level[i]! - level[to]! + 1));
  return [...rounds].reduce(
    (sum, [to, size]) => sum + size * Math.max(loopLimit, loops[steps[to]!.name] ?? 0),
    Math.max(0, ...level),
  );
}

/** The hand-offs the workflow needs when a limit set by hand is lower; else null. */
export function handoffsShort(
  steps: readonly Pick<WorkflowStep, 'name' | 'transition'>[],
  loopLimit: number,
  maxDepth: number | null,
) {
  const needed = handoffsNeeded(steps, loopLimit);
  return maxDepth !== null && needed > maxDepth ? needed : null;
}

/** The inbox item of a workflow: confirm a step (`approval_before`) or decide after a stop. */
export const workflowApprovalSchema = z.object({
  kind: z.literal('workflow'),
  action: z.enum(['start_step', 'escalated', 'step_failed', 'interrupted', 'deliverables']),
  instanceId: z.guid(),
  stepName: z.string(),
  taskTitle: z.string(),
  reason: z.string().nullable(),
  title: z.string(),
  error: z.string().optional(),
  // #178: the step **Send back** goes to, on a merge step's cards.
  sendBackTo: z.string().optional(),
  // #159: the files the step waits on, for the card's links.
  deliverables: z
    .array(z.object({ name: z.string(), version: z.number(), runId: z.guid() }))
    .optional(),
});
export type WorkflowApproval = z.infer<typeof workflowApprovalSchema>;

/** What the runner needs to merge one pull request; the runner resolves the token on the host. */
export const mergeCommandSchema = z.object({
  runId: z.guid(),
  // #74: absent on commands queued before code hosts existed, which were all GitHub.
  host: codeHostSchema.default('github'),
  // GitLab: the group path, subgroups included.
  owner: z.string().min(1).max(255),
  // #75: GitLab's instance (`gitlabBase()` form); null = the host's public site.
  baseUrl: z.string().url().max(500).nullable().default(null),
  repo: z.string().min(1).max(100),
  number: z.number().int().positive(),
  method: z.enum(['squash', 'merge', 'rebase']),
  // #248: absent on commands queued before it existed.
  requiredChecks: z.array(z.string()).default([]),
  connection: credentialCarrierSchema.nullable(),
  // The folder the reviewer worked in; its HEAD is the commit that was reviewed.
  worktree: z.string().nullable(),
  // A person approved this merge: take the pull request's current head instead of the reviewed one.
  trustHead: z.boolean(),
  // #66: checks still running (or a required one not started) end the run as `checks_pending`
  // instead of refusing; the API tries again until the project's timeout.
  waitForChecks: z.boolean().default(false),
  // #69: the repository came from the pull request link, not a GitHub task source; the runner
  // refuses unless it is the worktree's `origin`.
  checkRemote: z.boolean().default(false),
  // #178: set when the step has a way back: the runner then also reads review comments and
  // conflicts before it merges, and reports what needs work.
  feedback: feedbackRequestSchema.nullable().default(null),
});
export type MergeCommand = z.infer<typeof mergeCommandSchema>;

/** #66: the error prefix of a merge run that stopped only because checks are still running. */
export const CHECKS_PENDING = 'checks_pending: ';
export const isChecksPending = (error: string | null | undefined) =>
  !!error?.startsWith(CHECKS_PENDING);

/** Merged pull requests the runner checks for a revert (#174); at most 50 per command. */
export const revertCheckCommandSchema = z.object({
  merges: z
    .array(
      mergeCommandSchema.pick({
        runId: true,
        host: true,
        baseUrl: true,
        owner: true,
        repo: true,
        number: true,
        connection: true,
      }),
    )
    .max(50),
});
export type RevertCheckItem = z.infer<typeof revertCheckCommandSchema>['merges'][number];

/** The runner's answer: per checked merge run, the reverting pull request or null. */
export const revertReportSchema = z.object({
  checked: z
    .array(
      z.object({
        runId: z.guid(),
        // #75: a pull/merge request link of any host, self-managed GitLab included.
        revertedBy: z
          .string()
          .max(500)
          .regex(
            new RegExp(`^(${CHANGE_REQUEST_URL_PATTERN})$`, 'i'),
            'not a pull/merge request link',
          )
          .nullable(),
      }),
    )
    .max(50),
});
