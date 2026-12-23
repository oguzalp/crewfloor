import { z } from 'zod';
import { outcomeSchema, reportListNames, type Transition } from './workflows';

/**
 * Bodies of the platform tools (#47) as the runner posts them to
 * `/api/v1/runner/runs/:id/platform/<tool>`. Each acts on the calling run only.
 */
export const PLATFORM_TOKEN_HEADER = 'x-crewfloor-run-token';

const text = (max: number) => z.string().trim().min(1).max(max);
// The payload goes into the next step's prompt, so it is bounded like a prompt section.
const payloadSchema = z
  .record(z.string(), z.unknown())
  .refine((x) => JSON.stringify(x).length <= 20000, 'The payload is too large (20000 characters)');

export const reportProgressSchema = z
  .object({ text: text(2000), percent: z.number().int().min(0).max(100).optional() })
  .strict();

/** #10: one test suite's results, as the agent's test runner printed them. */
export const reportTestsSchema = z
  .object({
    suite: text(100),
    passed: z.number().int().min(0),
    failed: z.number().int().min(0),
    skipped: z.number().int().min(0).default(0),
    coverage: z.number().min(0).max(100).optional(),
    failures: z
      .array(
        z.object({ name: text(300), message: z.string().trim().max(2000).optional() }).strict(),
      )
      .max(50)
      .optional(),
    command: text(500).optional(),
    durationMs: z.number().int().min(0).optional(),
  })
  .strict();
export type ReportTests = z.infer<typeof reportTestsSchema>;
/** At most this many suites per run; reporting a suite again replaces it. */
export const MAX_TEST_SUITES = 20;

export const platformCommentSchema = z.object({ text: text(4000) }).strict();

const reportList = z.array(text(500)).max(20);

/**
 * #106: what a step reports when it ends. Only `status` routes the workflow; the lists are for the
 * person and the next step ("completed with warnings" = success + warnings).
 */
export const stepReportSchema = z
  .object({
    status: outcomeSchema,
    summary: text(3000),
    warnings: reportList.default([]),
    assumptions: reportList.default([]),
    questions: reportList.default([]),
    artifacts: reportList.default([]),
  })
  .strict();
export type StepReport = z.infer<typeof stepReportSchema>;

/** The report as stored on a run: where it came from as well (#106). */
export type StoredReport = Omit<StepReport, 'summary'> & {
  summary: string | null;
  source: 'structured' | 'handoff' | 'text';
};

/**
 * The JSON Schema a Claude step's final answer must match (`--json-schema` / `outputFormat`),
 * written by hand to stay within what the structured-output tool accepts.
 */
export const STEP_REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    status: {
      type: 'string',
      enum: ['success', 'failed', 'blocked'],
      description:
        'success: the work of this step is done; failed: it was judged not good enough; blocked: it cannot go on without a person',
    },
    summary: { type: 'string', description: 'What was done, for the next step and the user' },
    warnings: { type: 'array', items: { type: 'string' }, description: 'Done, but worth a look' },
    assumptions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Choices you made yourself instead of asking',
    },
    questions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Open questions that did not stop the work',
    },
    artifacts: {
      type: 'array',
      items: { type: 'string' },
      description: 'Pull request URLs, branches, files',
    },
  },
  required: ['status', 'summary'],
  additionalProperties: false,
} as const;

export const handoffSchema = z
  .object({
    toStep: z.string().trim().min(1).max(60).optional(),
    // Before #106; `status` wins when both are given.
    verdict: z.enum(['pass', 'fail']).optional(),
    status: outcomeSchema.optional(),
    summary: text(3000),
    warnings: reportList.optional(),
    assumptions: reportList.optional(),
    questions: reportList.optional(),
    artifacts: reportList.optional(),
    payload: payloadSchema.optional(),
  })
  .strict();
export type PlatformHandoff = z.infer<typeof handoffSchema>;

// The caller picks the id and repeats the call with it until the inbox has an answer.
export const requestApprovalSchema = z
  .object({
    approvalId: z.guid(),
    question: text(2000),
    options: z.array(text(200)).max(10).optional(),
  })
  .strict();

export const assignTaskSchema = z
  .object({
    // Becomes the new run's id, so a repeated call never files a second task.
    requestId: z.guid(),
    title: text(200),
    brief: z.string().max(30000).default(''),
    // An agent id, else a role name.
    agentOrRole: text(100),
    parentTaskId: z.guid().optional(),
  })
  .strict();
export type AssignTask = z.infer<typeof assignTaskSchema>;

type Lists = Partial<Pick<StepReport, 'warnings' | 'assumptions' | 'questions' | 'artifacts'>>;

/** #106: the report's lists as markdown sections, for the next step and the tracker comment. */
export function reportSections(r: Lists) {
  const titles = {
    warnings: 'Warnings',
    assumptions: 'Assumptions',
    questions: 'Open questions',
    artifacts: 'Artifacts',
  } as const;
  return (Object.keys(titles) as (keyof typeof titles)[])
    .filter((k) => r[k]?.length)
    .map((k) => `${titles[k]}:\n${r[k]!.map((x) => `- ${x}`).join('\n')}`)
    .join('\n\n');
}

/** The text the next step gets as `{{handoff}}`: the summary, the report's lists, the payload. */
export const handoffText = (h: Pick<PlatformHandoff, 'summary' | 'payload'> & Lists) =>
  [h.summary, reportSections(h), h.payload ? JSON.stringify(h.payload, null, 2) : '']
    .filter(Boolean)
    .join('\n\n');

/**
 * #106: the inbox title when the step's `review_if` lists are not empty in a successful report;
 * the next step then waits for a person before it starts. Null = go on at once.
 */
export function reviewTitle(
  current: Transition | null,
  report: StoredReport | null,
  steps: { id: string; name: string }[],
  nextStepId: string,
): string | null {
  if (report?.status !== 'success' || !current?.review_if?.length) return null;
  // `deliverables` (#159) holds the step itself, before it moves on.
  const found = reportListNames.filter((k) => current.review_if!.includes(k) && report[k].length);
  if (!found.length) return null;
  const next = steps.find((x) => x.id === nextStepId)?.name ?? 'the next step';
  const what = found.map((k) => `${report[k].length} ${k === 'questions' ? 'open questions' : k}`);
  return `Review ${what.join(', ')} before ${next}`;
}
