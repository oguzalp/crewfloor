import { z } from 'zod';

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

export const platformCommentSchema = z.object({ text: text(4000) }).strict();

export const handoffSchema = z
  .object({
    toStep: z.string().trim().min(1).max(60).optional(),
    verdict: z.enum(['pass', 'fail']).optional(),
    summary: text(3000),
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

/** The text the next step gets as `{{handoff}}`: the summary, then the payload as JSON. */
export const handoffText = (h: Pick<PlatformHandoff, 'summary' | 'payload'>) =>
  h.payload ? `${h.summary}\n\n${JSON.stringify(h.payload, null, 2)}` : h.summary;
