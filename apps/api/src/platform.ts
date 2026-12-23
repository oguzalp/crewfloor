import { randomUUID } from 'node:crypto';
import { eq, sql as dsql } from 'drizzle-orm';
import {
  handoffSchema,
  MAX_TEST_SUITES,
  platformCommentSchema,
  reportTestsSchema,
  redact,
  reportProgressSchema,
  requestApprovalSchema,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import { ConflictError } from './errors.js';
import { handoffFor, handoffSource } from './run-result.js';
import { ingest } from './service.js';
import { enqueueOutbox } from './task-sources.js';
import { commentsForAgent } from './task-comments.js';
import type { PlatformRun } from './platform-token.js';
import * as s from './schema.js';

/**
 * The platform tools (#47) on the API side. Every function acts on the run whose capability token
 * the route checked; none can reach another run's task. Platform messages carry a `kind`, so
 * finalAnswer() never mistakes them for the agent's answer.
 */

/** Writes one platform `message` event; false when the source id was already used. */
export async function platformMessage(
  tx: Pick<Tx, 'insert'>,
  runId: string,
  sourceId: string,
  data: Record<string, unknown>,
) {
  const rows = await tx
    .insert(s.events)
    .values({ id: randomUUID(), runId, sourceId, sequence: 0, type: 'message', data: redact(data) })
    .onConflictDoNothing()
    .returning({ id: s.events.id });
  return rows.length > 0;
}

/**
 * The run's task, its newest tracker comments (quoted, untrusted) and what the previous workflow
 * step handed over (null outside a workflow).
 */
export async function readTask(run: PlatformRun) {
  const [task] = run.taskId
    ? await db.select().from(s.tasks).where(eq(s.tasks.id, run.taskId))
    : [];
  const [from] = await db
    .select({ runId: s.handoffs.fromRunId })
    .from(s.handoffs)
    .where(eq(s.handoffs.toRunId, run.id));
  return {
    task: task
      ? {
          id: task.id,
          title: task.title,
          brief: task.description,
          status: task.status,
          url: task.externalUrl,
          parentTaskId: task.parentId,
          comments: await commentsForAgent(task.id),
        }
      : null,
    handoff: from?.runId ? await handoffFor(db, from.runId) : null,
  };
}

export async function reportProgress(run: PlatformRun, raw: unknown) {
  const body = reportProgressSchema.parse(raw);
  await platformMessage(db, run.id, `platform:progress:${randomUUID()}`, {
    kind: 'progress',
    ...body,
  });
  return { ok: true };
}

/**
 * #10: one suite's test results. Reporting a suite again replaces it, so a re-run after a fix
 * wins; a run holds at most MAX_TEST_SUITES suites.
 */
export async function reportTests(run: PlatformRun, raw: unknown) {
  const body = reportTestsSchema.parse(redact(raw));
  const row = {
    passed: body.passed,
    failed: body.failed,
    skipped: body.skipped,
    coverage: body.coverage ?? null,
    failures: body.failures ?? [],
    command: body.command ?? null,
    durationMs: body.durationMs ?? null,
    reportedAt: new Date(),
  };
  await db.transaction(async (tx) => {
    // Serialises reports of one run, so the suite limit holds under parallel calls.
    await tx.execute(dsql`SELECT 1 FROM runs WHERE id=${run.id} FOR UPDATE`);
    const suites = await tx
      .select({ suite: s.runTests.suite })
      .from(s.runTests)
      .where(eq(s.runTests.runId, run.id));
    if (suites.length >= MAX_TEST_SUITES && !suites.some((x) => x.suite === body.suite))
      throw new ConflictError(`A run can report at most ${MAX_TEST_SUITES} test suites`);
    await tx
      .insert(s.runTests)
      .values({ runId: run.id, suite: body.suite, ...row })
      .onConflictDoUpdate({ target: [s.runTests.runId, s.runTests.suite], set: row });
  });
  return { ok: true };
}

/** #10: a run's reported suites, oldest report first. */
export async function runTests(runId: string) {
  return db
    .select()
    .from(s.runTests)
    .where(eq(s.runTests.runId, runId))
    .orderBy(s.runTests.reportedAt);
}

/** A note on the run; on a tracker task it is also queued as a comment for the tracker. */
export async function comment(run: PlatformRun, raw: unknown) {
  const { text } = platformCommentSchema.parse(raw);
  const id = randomUUID();
  const [agent] = run.agentId
    ? await db.select({ name: s.agents.name }).from(s.agents).where(eq(s.agents.id, run.agentId))
    : [];
  await db.transaction(async (tx) => {
    await platformMessage(tx, run.id, `platform:comment:${id}`, { kind: 'comment', text });
    if (run.taskId)
      await enqueueOutbox(
        tx,
        run.taskId,
        'comment',
        { body: redact(`**${agent?.name ?? 'Agent'}** (Crewfloor): ${text}`) },
        `platform:comment:${id}`,
      );
  });
  return { ok: true };
}

/** Records the run's one hand-off; the workflow advances from it once the run has ended. */
export async function handoff(run: PlatformRun, raw: unknown) {
  // Redacted before validation, so the stored hand-off always parses again in advance().
  const { summary, ...rest } = handoffSchema.parse(redact(raw));
  const recorded = await platformMessage(db, run.id, handoffSource(run.id), {
    kind: 'handoff',
    text: summary,
    ...rest,
  });
  if (!recorded) throw new ConflictError('This run already handed off');
  return { ok: true };
}

/**
 * An approval-inbox item asked through the run's own `approval` event, so the run waits like for
 * a provider permission. The caller repeats the call with the same id until `decision` is set.
 */
export async function requestApproval(run: PlatformRun, raw: unknown) {
  const { approvalId, question, options } = requestApprovalSchema.parse(raw);
  const decision = await askInbox(run, approvalId, {
    kind: 'question',
    title: question,
    question,
    ...(options ? { options } : {}),
  });
  return { approvalId, decision };
}

/**
 * Files the inbox item once and returns its decision (null while open). A decided item moves the
 * run back to running, unless another item is still open.
 */
export async function askInbox(
  run: PlatformRun,
  approvalId: string,
  request: Record<string, unknown>,
) {
  const [existing] = await db.select().from(s.approvals).where(eq(s.approvals.id, approvalId));
  if (existing && existing.runId !== run.id) throw new ConflictError('This request id is taken');
  const event = (sourceId: string, type: 'approval' | 'status', data: Record<string, unknown>) =>
    ingest({
      id: randomUUID(),
      runId: run.id,
      sourceId,
      sequence: 0,
      type,
      data,
      at: new Date().toISOString(),
    });
  if (!existing) {
    await event(`platform:approval:${approvalId}`, 'approval', { approvalId, ...request });
    return null;
  }
  const decision = existing.decision as 'allow' | 'deny' | null;
  if (decision) await event(`platform:resume:${approvalId}`, 'status', { status: 'running' });
  return decision;
}
