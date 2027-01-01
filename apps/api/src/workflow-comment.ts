import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  commentCommandSchema,
  isReviewStep,
  redact,
  reportSections,
  reviewCommentBody,
  type Outcome,
  type StoredReport,
  type Transition,
} from '@crewfloor/shared';
import { db } from './db.js';
import { finalAnswer } from './run-result.js';
import { instancePull, NoPullRequestError } from './workflow-merge.js';

const ANSWER_MAX = 20_000;
type Step = { id: string; name: string; targetKind: string; transition: Transition };
type Reviewed = { runId: string; report: StoredReport | null; branch?: string };

/** What one reviewer wrote: its summary and lists unless the reply has them, and the reply. */
async function reviewText({ runId, report }: Reviewed) {
  const reply = await finalAnswer(db, runId, ANSWER_MAX);
  const summary = report?.summary && !reply.includes(report.summary) ? report.summary : null;
  // A status line's lists were read from the reply itself.
  const lists = report && report.source !== 'text' ? reportSections(report) : null;
  return [summary, lists, reply].filter(Boolean).join('\n\n');
}

/**
 * #276: hands a finished review to the runner as one comment on the instance's pull or merge
 * request, on any code host. Best effort: whatever keeps it from being posted is a note on the
 * run, and the workflow goes on.
 */
export async function commentReview(
  tx: TransactionSql,
  f: { id: string; taskId: string; currentStepId: string },
  steps: Step[],
  outcome: Outcome,
  reviews: Reviewed[],
) {
  const step = steps.find((x) => x.id === f.currentStepId);
  // A blocked report asks a person something; its card does that.
  if (!step || outcome === 'blocked' || !isReviewStep(steps, step.name)) return;
  const [inst] = await tx`SELECT i.worktree, w.project_id, p.review_comments
    FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
    JOIN projects p ON p.id = w.project_id WHERE i.id=${f.id}`;
  if (!inst?.review_comments) return;
  const runId = reviews[0]!.runId;
  try {
    const { target, connection } = await instancePull(tx, runId, f.id, f.taskId, inst.project_id);
    const names = await tx`SELECT r.id, a.name FROM runs r JOIN agents a ON a.id = r.agent_id
      WHERE r.id IN ${tx(reviews.map((x) => x.runId))}`;
    const parts = [];
    for (const review of reviews) {
      const agent = names.find((x) => x.id === review.runId)?.name as string | undefined;
      const by = [review.branch, agent].filter(Boolean).join(' · ') || null;
      parts.push({ by, text: redact(await reviewText(review)) as string });
    }
    const payload = commentCommandSchema.parse({
      ...target,
      runId,
      connection,
      worktree: inst.worktree,
      body: reviewCommentBody(step.name, outcome, parts),
    });
    await tx`INSERT INTO commands(run_id,type,payload) VALUES(${runId},'comment-pr',${tx.json(payload)})`;
  } catch (e) {
    // A review of work without a pull request has nowhere to go; a database error is not ours.
    if (e instanceof NoPullRequestError) return;
    if (!(e instanceof Error) || 'severity' in e) throw e;
    const data = redact({
      kind: 'review_comment',
      text: `Could not post this result on the pull request: ${e.message}`,
    });
    await tx`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${runId},${`review-comment:${runId}`},0,'message',${tx.json(data)})
      ON CONFLICT DO NOTHING`;
  }
}
