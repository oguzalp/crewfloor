import { z } from 'zod';

/**
 * #178: what a pull request needs before it can merge, as the runner read it at the merge step.
 * Every text in it comes from outside (check logs, comments): data for an agent, never orders.
 */
export const FEEDBACK_CHECKS_MAX = 20;
export const FEEDBACK_LOGS_MAX = 5;
export const FEEDBACK_COMMENTS_MAX = 20;
/** Where the runner cuts. The schema does not check it: redaction can lengthen a text again. */
export const FEEDBACK_LOG_CHARS = 3000;
export const FEEDBACK_BODY_CHARS = 1500;

const url = z.string().max(1000).nullable();
export const failedCheckSchema = z.object({
  name: z.string(),
  url,
  /** What the check itself reported, if anything. */
  summary: z.string().nullable(),
  /** The end of its log, when the host offers one and the token may read it. */
  log: z.string().nullable(),
});
export type FailedCheck = z.infer<typeof failedCheckSchema>;

export const reviewNoteFromHostSchema = z.object({
  id: z.string().max(200),
  /** `changes` = the text of a review that requests changes, `comment` = a comment on a line. */
  kind: z.enum(['changes', 'comment']),
  author: z.string().max(200),
  body: z.string(),
  path: z.string().max(1000).nullable(),
  line: z.number().int().nullable(),
  url,
  at: z.string().max(50),
});
export type HostComment = z.infer<typeof reviewNoteFromHostSchema>;

export const mergeFeedbackSchema = z.object({
  url,
  checks: z.array(failedCheckSchema).max(FEEDBACK_CHECKS_MAX),
  comments: z.array(reviewNoteFromHostSchema).max(FEEDBACK_COMMENTS_MAX),
  /** Failed checks and comments left out by the limits above. */
  omitted: z.number().int().min(0).default(0),
  conflict: z.boolean(),
  /** What could not be read, and why. */
  missing: z.array(z.string()).max(20),
  /** A person sent the pull request back; without it something above must need work. */
  sentBack: z.boolean().default(false),
});
export type MergeFeedback = z.infer<typeof mergeFeedbackSchema>;

/** The `artifact` event kind that carries it on the merge run. */
export const MERGE_FEEDBACK = 'merge_feedback';

/** What the runner needs to read it. */
export const feedbackRequestSchema = z.object({
  /** Bots whose comments count, by login. */
  bots: z.array(z.string()).default([]),
  /** Comments an earlier round already handed to an agent: they start no second round. */
  seen: z.array(z.string()).default([]),
});
export type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

/** A bot's login as people write it: `@Copilot`, `coderabbitai[bot]`. */
export const botLogin = (name: string) =>
  name
    .trim()
    .replace(/^@/, '')
    .replace(/\[bot\]$/i, '')
    .toLowerCase();

export const reviewBotsSchema = z
  .array(z.string().trim().min(1).max(100))
  .max(20)
  .transform((names) => [...new Set(names.map(botLogin).filter(Boolean))]);

export const needsWork = (f: MergeFeedback) =>
  f.checks.length > 0 || f.comments.length > 0 || f.conflict;

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
};

/** Why the pull request goes back, in one line: "check test failed, 2 review comments". */
export function feedbackSummary(f: MergeFeedback) {
  const names = f.checks.slice(0, 3).map((c) => oneLine(c.name, 60));
  const more = f.checks.length - names.length;
  const comments = f.comments.filter((c) => c.kind === 'comment').length;
  const asked = [
    ...new Set(f.comments.filter((c) => c.kind === 'changes').map((c) => oneLine(c.author, 40))),
  ];
  const parts = [
    names.length &&
      `check${f.checks.length > 1 ? 's' : ''} ${names.join(', ')}${more ? ` and ${more} more` : ''} failed`,
    asked.length && `changes requested by ${asked.slice(0, 3).join(', ')}`,
    comments && `${comments} review comment${comments > 1 ? 's' : ''}`,
    f.conflict && 'conflicts with the base branch',
  ].filter(Boolean);
  if (f.sentBack) return ['sent back by a person', ...parts].join(', ');
  return parts.join(', ');
}
