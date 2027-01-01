import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, ne, not, sql as dsql, type SQL } from 'drizzle-orm';
import { db, sql, type Tx } from './db.js';
import { assertProjectActive } from './project-archive.js';
import { resolveLaunch } from './launch-agent.js';
import { paidBy, signInRefusal, type Starter } from './own-sign-in.js';
export { scheduleTick, setScheduleEnabled } from './schedules.js';
import { ConflictError, ForbiddenError } from './errors.js';
import { askExtensions, withAdditions } from './extension-runs.js';
import { runnerReports } from './runners.js';
import { recordUsage } from './usage.js';
import { heldRuns, holdForLimit, recordRateLimit } from './provider-limits.js';
import { blockRun, expireBudgetApprovals, reserve, settleRun, stopIfOverCap } from './budgets.js';
import { allowCategories, allowCommandRule } from './agents.js';
import { notesForRun } from './agent-notes.js';
import { dropRoutineTask, resolveRoutineApproval } from './routines.js';
import { enqueueStatus } from './task-sources.js';
import { enqueueRunResult, storeReply } from './run-result.js';
import { resolveWorkflowApproval } from './workflow-approvals.js';
import { resolveBatchApproval } from './batches.js';
import { askAboutPlan, resolvePlanApproval } from './plan-first.js';
import { noteStartWithoutPlan } from './ceo-blocked.js';
import { mintPlatformToken } from './platform-token.js';
import {
  carrySessionFields,
  clearSessionContent,
  recordSessionContent,
  takeSessionContent,
} from './external-session-events.js';
import * as s from './schema.js';
import {
  eventSchema,
  launchSchema,
  PLAN_FIRST_PROMPT,
  parseSkill,
  redact,
  terminal,
  canTransition,
  classifyRequest,
  rememberable,
  requestCommand,
  commandShortcut,
  requestPreview,
  agentQuestions,
  checkAnswers,
  type QuestionAnswers,
  heldBy,
  killSwitchSchema,
  concurrencySchema,
  goalContextLine,
  foreignRunError,
  sessionObservationSchema,
  type TaskStatus,
  type CredentialCarrier,
  type RunInput,
  withNotes,
} from '@crewfloor/shared';

export async function enqueueRun(
  raw: unknown,
  id: string = randomUUID(),
  extra: Record<string, unknown> = {},
  startedBy: Starter = null,
) {
  const input = launchSchema.parse(raw);
  if (input.planFirst && !input.taskId) throw new Error('Plan first needs a task');
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, input.projectId));
  if (!project) throw new Error('Project not found');
  // A replay of an accepted run id still answers with the stored run below.
  if (project.archivedAt || project.folderStatus !== 'ready') {
    const [accepted] = await db.select({ id: s.runs.id }).from(s.runs).where(eq(s.runs.id, id));
    if (!accepted) assertProjectActive(project);
  }
  const { launch, agentId, carry } = await sql.begin((tx) =>
    resolveLaunch(tx, input, { startedBy }),
  );
  await refuseMissingCredential(
    'connection' in carry ? carry.connection : undefined,
    id,
    project.runnerId,
  );
  const [run] = await db
    .insert(s.runs)
    .values({
      id,
      ...launch,
      provider: launch.provider!,
      agentId,
      taskId: launch.taskId || null,
      // Chat runs (#122): set by a conversation message or a run-page continue of a chat run.
      conversationId: typeof extra.conversationId === 'string' ? extra.conversationId : null,
      status: 'queued',
      startedBy,
      input: {
        ...launch,
        ...carry,
        ...extra,
      },
    })
    .onConflictDoNothing()
    .returning();
  if (!run) {
    const [existing] = await db.select().from(s.runs).where(eq(s.runs.id, id));
    const storedInput = existing?.input as Record<string, unknown> | undefined;
    if (
      !existing ||
      JSON.stringify(launchSchema.parse(existing.input)) !==
        JSON.stringify(launchSchema.parse(launch)) ||
      storedInput?.sessionId !== extra.sessionId ||
      storedInput?.worktree !== extra.worktree
    )
      throw new Error('Idempotency key conflict');
    return existing;
  }
  return run;
}

/**
 * Refuses a launch whose key the project's runner last reported unset, or whose sealed key was
 * sealed to another runner key. Only an explicit report blocks: an unreported ref passes and the runner stays
 * fail-closed. A replay of an accepted run id passes so the idempotent path can return the stored run.
 */
async function refuseMissingCredential(
  connection:
    { name: string; credentialRef: string | null; keyId?: string | null } | null | undefined,
  runId: string,
  runnerId: string,
) {
  if (!connection?.credentialRef && !connection?.keyId) return;
  const reported = (await runnerReports()).get(runnerId);
  const ref = connection.credentialRef;
  const missing = ref
    ? reported?.connections?.[ref] === false
    : !!reported?.sealKey && reported.sealKey.keyId !== connection.keyId;
  if (!missing) return;
  const [existing] = await db.select({ id: s.runs.id }).from(s.runs).where(eq(s.runs.id, runId));
  if (existing) return;
  throw new Error(
    ref
      ? `Connection "${connection.name}" is missing on the runner host: set ${ref} in .env and restart the runner`
      : `Connection "${connection.name}" was sealed to another runner key: re-enter the key in Settings › Connections`,
  );
}

const isPlanRun = (input: unknown) => (input as { planFirst?: boolean } | null)?.planFirst === true;

/**
 * #225: a working run reports its changes again and again, each time whole. Only the newest stays;
 * a live diff that arrives after a newer one (a batch sent twice) goes at once.
 */
async function keepNewestDiff(tx: Tx, runId: string, e: { id: string; at: string }) {
  const at = new Date(e.at);
  const diffs = and(
    eq(s.events.runId, runId),
    eq(s.events.type, 'artifact'),
    dsql`${s.events.data}->>'kind' = 'diff'`,
  );
  const live = dsql`${s.events.data}->>'live' = 'true'`;
  const [newer] = await tx
    .select({ id: s.events.id })
    .from(s.events)
    .where(and(diffs, gt(s.events.at, at)))
    .limit(1);
  await tx
    .delete(s.events)
    .where(and(diffs, live, newer ? eq(s.events.id, e.id) : ne(s.events.id, e.id)));
}

/** Stored history was last seen when its thread changed, not when the runner listed it (#242). */
function observedAt(d: { evidence?: string | null; updatedAt?: number | null }, at: string) {
  const event = new Date(at);
  if (d.evidence !== 'history' || !d.updatedAt || d.updatedAt < 0) return event;
  const changed = new Date(d.updatedAt * 1000);
  return changed < event ? changed : event;
}

/** `runnerId`: the runner that posted it (#67), which must own the run's project. */
export async function ingest(raw: unknown, runnerId?: string) {
  const e = eventSchema.parse(raw);
  // The API writes the external MCP audit itself; a runner may never forge it.
  if (e.type === 'external') throw new Error('External events come from the API only');
  // Events without a run (external sessions) are observation only, so any runner may send them.
  if (runnerId && e.runId) {
    const [owner] = await db
      .select({ runnerId: s.projects.runnerId })
      .from(s.runs)
      .innerJoin(s.projects, eq(s.projects.id, s.runs.projectId))
      .where(eq(s.runs.id, e.runId));
    if (owner && owner.runnerId !== runnerId) throw new ForbiddenError(foreignRunError);
  }
  e.data = redact(e.data);
  const content = e.type === 'session' ? takeSessionContent(e.data) : [];
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(s.events)
      .values({ ...e, at: new Date(e.at) })
      .onConflictDoNothing()
      .returning();
    if (!inserted.length) return;
    if (e.runId) {
      const [run] = await tx.select().from(s.runs).where(eq(s.runs.id, e.runId)).for('update');
      if (!run) throw new Error('Unknown run');
      if (
        e.type === 'status' &&
        typeof e.data.status === 'string' &&
        canTransition(run.status, e.data.status)
      ) {
        let status = e.data.status;
        if (status === 'running') {
          const pending = await tx
            .select({ id: s.approvals.id })
            .from(s.approvals)
            .where(and(eq(s.approvals.runId, e.runId), dsql`${s.approvals.decision} IS NULL`))
            .limit(1);
          if (pending.length) status = 'waiting_approval';
        }
        if (
          ![
            'running',
            'waiting_approval',
            'completed',
            'failed',
            'cancelled',
            'interrupted',
          ].includes(status)
        )
          throw new Error('Invalid status');
        // 39b's runner reports a provider budget stop as a status with reason 'budget'; #100 a
        // used-up plan limit as 'provider_limit' (held until its reset, never a plain failure).
        const limited = status === 'failed' && e.data.reason === 'provider_limit';
        const reason =
          e.data.reason === 'budget' ? 'budget' : limited ? 'provider_limit' : run.reason;
        if (limited) await holdForLimit(tx, e.runId, e.data.resetsAt);
        await tx
          .update(s.runs)
          .set({
            status,
            reason,
            updatedAt: new Date(),
            ...(typeof e.data.error === 'string' ? { error: e.data.error.slice(0, 10000) } : {}),
            ...(typeof e.data.worktree === 'string' ? { worktree: e.data.worktree } : {}),
          })
          .where(eq(s.runs.id, e.runId));
        // #188: a run that only planned is no result yet: its card, not the task's status, asks.
        const planned = status === 'completed' && isPlanRun(run.input);
        if (terminal(status))
          await tx
            .update(s.approvals)
            .set({ decision: 'deny', resolvedAt: new Date() })
            .where(and(eq(s.approvals.runId, e.runId), dsql`${s.approvals.decision} IS NULL`));
        const asked = planned && (await askAboutPlan(tx, e.runId));
        if (run.taskId) {
          const next: TaskStatus = planned
            ? asked
              ? 'in_progress'
              : 'blocked'
            : status === 'completed'
              ? 'review'
              : ['failed', 'interrupted'].includes(status)
                ? 'blocked'
                : status === 'cancelled'
                  ? reason === 'budget'
                    ? 'blocked'
                    : 'new'
                  : 'in_progress';
          const changed = await tx
            .update(s.tasks)
            .set({ status: next })
            .where(
              and(
                eq(s.tasks.id, run.taskId),
                dsql`${s.tasks.status} != 'done'`,
                ne(s.tasks.status, next),
              ),
            )
            .returning({ id: s.tasks.id });
          if (changed.length) await enqueueStatus(tx, run.taskId, next);
          if (!planned) await enqueueRunResult(tx, e.runId, status);
        }
        if (terminal(status)) {
          await storeReply(tx, e.runId);
          await noteStartWithoutPlan(tx, e.runId);
          await settleRun(tx, e.runId, true);
          await tx.update(s.commands).set({ status: 'done' }).where(eq(s.commands.runId, e.runId));
          await tx
            .update(s.sessions)
            .set({ status, lastSeen: new Date() })
            .where(and(eq(s.sessions.runId, e.runId), dsql`${s.sessions.parentId} IS NULL`));
          await tx
            .update(s.sessions)
            .set({ status: 'unknown', lastSeen: new Date() })
            .where(
              and(
                eq(s.sessions.runId, e.runId),
                dsql`${s.sessions.parentId} IS NOT NULL`,
                inArray(s.sessions.status, ['queued', 'running', 'waiting_approval']),
              ),
            );
        }
      }
      if (e.type === 'artifact' && e.data.kind === 'diff') await keepNewestDiff(tx, e.runId, e);
      if (e.type === 'rate_limit') await recordRateLimit(tx, e.runId, e.data);
      if (e.type === 'approval' && !terminal(run.status)) {
        const approvalId = String(e.data.approvalId);
        if (!/^[0-9a-f-]{36}$/i.test(approvalId)) throw new Error('Invalid approval ID');
        await tx
          .insert(s.approvals)
          .values({ id: approvalId, runId: e.runId, request: e.data })
          .onConflictDoNothing();
        await tx
          .update(s.runs)
          .set({ status: 'waiting_approval', updatedAt: new Date() })
          .where(eq(s.runs.id, e.runId));
      }
      // Duplicate event ids returned above, so each usage event is recorded exactly once.
      if (e.type === 'usage') {
        await recordUsage(tx, run, e);
        await settleRun(tx, run.id, terminal(run.status));
        await stopIfOverCap(tx, run);
      }
      if (e.type === 'session' && e.data.root === true && typeof e.data.nativeId === 'string')
        await tx.update(s.runs).set({ sessionId: e.data.nativeId }).where(eq(s.runs.id, e.runId));
      const baseline = e.type === 'session' ? e.data.baselineContextTokens : undefined;
      if (typeof baseline === 'number' && Number.isFinite(baseline) && baseline >= 0)
        await tx
          .update(s.runs)
          .set({
            input: dsql`jsonb_set(${s.runs.input}, '{baselineContextTokens}', to_jsonb(${baseline}::bigint))`,
          })
          .where(eq(s.runs.id, e.runId));
      const effort = e.type === 'session' && e.data.root === true ? e.data.effort : undefined;
      if (effort && typeof effort === 'object' && 'applied' in effort) {
        const applied = typeof effort.applied === 'string' ? effort.applied.slice(0, 20) : 'none';
        await tx.update(s.runs).set({ appliedEffort: applied }).where(eq(s.runs.id, e.runId));
      }
    }
    // OpenRouter runs report effort in a session event but have no provider session to file.
    // #114: ACP runs keep their session id on the run (Continue) but file no local session.
    if (e.type === 'session' && e.data.provider !== 'openrouter' && e.data.provider !== 'acp') {
      // Validated, not coerced: a malformed observation is refused instead of filed as text (#48).
      const d = sessionObservationSchema.parse(e.data);
      const session = {
        id: `${d.provider}:${d.nativeId}`,
        provider: d.provider,
        parentId: d.parentId ? `${d.provider}:${d.parentId}` : null,
        runId: e.runId,
        title: (d.title || 'Agent session').slice(0, 200),
        path: d.path || null,
        managed: !!e.runId,
        status: d.status || 'unknown',
        evidence: d.evidence || 'history',
        lastSeen: observedAt(d, e.at),
        data: d as Record<string, unknown>,
        hiddenAt: null as Date | null,
      };
      // Serialize session observations, including first insert and delayed hook delivery.
      await tx.execute(dsql`SELECT pg_advisory_xact_lock(hashtext(${session.id}))`);
      const [existing] = await tx.select().from(s.sessions).where(eq(s.sessions.id, session.id));
      if (existing && d.parentId === undefined) session.parentId = existing.parentId;
      // A removed session stays hidden for older observations (history rediscovery, late hooks) and
      // comes back with a newer one (#284).
      if (existing?.hiddenAt && session.lastSeen <= existing.hiddenAt)
        session.hiddenAt = existing.hiddenAt;
      // History may move back: rows stored before #242 carry the time of the last refresh.
      const historyOnly = existing?.evidence === 'history' && session.evidence === 'history';
      const previous = existing?.data as Record<string, any> | undefined;
      const carried = carrySessionFields(d, previous);
      if (typeof d.activity === 'string')
        session.data = {
          ...d,
          activities: [
            ...(Array.isArray(previous?.activities) ? previous.activities : []),
            {
              id: e.id,
              at: e.at,
              activity: d.activity,
              status: session.status,
              ...(typeof d.message === 'string' ? { message: d.message } : {}),
            },
          ].slice(-30),
        };
      // A transcript tail event adds content only (#238): status, last seen and activities stay.
      if (d.transcript === true && existing) {
        if (!existing.managed)
          await tx
            .update(s.sessions)
            .set({ data: { ...previous, ...carried } })
            .where(eq(s.sessions.id, session.id));
      } else if (
        (!existing?.managed || session.managed) &&
        !(existing?.evidence === 'hook' && session.evidence === 'history') &&
        (!existing || historyOnly || existing.lastSeen <= session.lastSeen)
      )
        await tx
          .insert(s.sessions)
          .values(session)
          .onConflictDoUpdate({ target: s.sessions.id, set: session });
      // Managed runs keep their trace in `events`; content is stored for external sessions only.
      if (!session.managed && !existing?.managed) {
        if (d.transcriptReset === true) await clearSessionContent(tx, session.id);
        await recordSessionContent(tx, session.id, new Date(e.at), content);
      }
    }
  });
}

export async function saveSkill(
  content: string,
  id?: string,
  expectedRevision?: number,
  source?: string,
) {
  const meta = parseSkill(content);
  return db.transaction(async (tx) => {
    if (id) {
      const [old] = await tx.select().from(s.skills).where(eq(s.skills.id, id)).for('update');
      if (!old) throw new Error('Skill not found');
      if (old.revision !== expectedRevision)
        throw new ConflictError(
          `Skill changed since it was opened: v${old.revision} is the latest. Your text was not saved.`,
        );
      const revision = old.revision + 1;
      const [updated] = await tx
        .update(s.skills)
        .set({ ...meta, content, revision })
        .where(eq(s.skills.id, id))
        .returning();
      await tx.insert(s.skillRevisions).values({ skillId: id, revision, content });
      return updated;
    }
    return insertSkill(tx, content, source);
  });
}
/** A new skill with its first revision. */
export async function insertSkill(tx: Tx, content: string, source?: string) {
  const [created] = await tx
    .insert(s.skills)
    .values({ ...parseSkill(content), content, source })
    .returning();
  await tx.insert(s.skillRevisions).values({ skillId: created.id, revision: 1, content });
  return created;
}

export async function resolveApproval(
  id: string,
  decision: 'allow' | 'deny',
  always = false,
  alwaysCommand = false,
  answers?: QuestionAnswers,
  decidedBy: string | null = null,
  sendBack = false,
) {
  // A request's kind never changes, so reading it before the transaction is safe. Workflow and batch
  // items sit on finished runs too, so they branch before the terminal-run check below.
  const [kind] = await db
    .select({ kind: dsql<string | null>`${s.approvals.request}->>'kind'` })
    .from(s.approvals)
    .where(eq(s.approvals.id, id));
  if (sendBack && kind?.kind !== 'workflow')
    throw new Error('Only a merge step can send work back');
  if (kind?.kind === 'workflow' || kind?.kind === 'batch' || kind?.kind === 'plan') {
    if (always || alwaysCommand)
      throw new Error('Only a permission request can be allowed for good');
    if (kind.kind === 'plan') return resolvePlanApproval(id, decision, decidedBy);
    return kind.kind === 'batch'
      ? resolveBatchApproval(id, decision)
      : resolveWorkflowApproval(id, decision, decidedBy, sendBack);
  }
  await db.transaction(async (tx) => {
    const [candidate] = await tx.select().from(s.approvals).where(eq(s.approvals.id, id));
    if (!candidate) throw new Error('Approval not found');
    const [run] = await tx
      .select()
      .from(s.runs)
      .where(eq(s.runs.id, candidate.runId))
      .for('update');
    if (!run) throw new Error('Run not found');
    const [approval] = await tx
      .select()
      .from(s.approvals)
      .where(eq(s.approvals.id, id))
      .for('update');
    if (!approval) throw new Error('Approval not found');
    if (approval.decision) {
      if (approval.decision !== decision) throw new Error('Approval already resolved');
      return;
    }
    if (terminal(run.status)) throw new Error('Run already finished; approval was not sent');
    const request = approval.request as Record<string, unknown>;
    const budget = request.kind === 'budget';
    const routine = request.kind === 'routine';
    if ((always || alwaysCommand) && (decision !== 'allow' || budget || routine))
      throw new Error('Only a permission request can be allowed for good');
    // #42: a question is answered, never just approved; dismissing it is a deny.
    const question = !!agentQuestions(request);
    if (answers && decision !== 'allow') throw new Error('A dismissed question takes no answers');
    if (answers) checkAnswers(request, answers);
    else if (question && decision === 'allow')
      throw new Error('Answer the question before sending');
    if (question && (always || alwaysCommand))
      throw new Error('A question cannot be allowed for good');
    // Lock order: run row, then the agents advisory lock (updateAgent takes only the latter).
    let remembered: string[] = [];
    let agentName: string | null = null;
    if (always) {
      const categories = rememberable(classifyRequest(request));
      if (!categories) throw new Error('Push, merge and unknown requests are never remembered');
      if (!run.agentId) throw new Error('This run has no agent');
      ({ name: agentName, changed: remembered } = await allowCategories(
        tx,
        run.agentId,
        categories,
      ));
    }
    let rule: string | null = null;
    if (alwaysCommand) {
      const command = requestCommand(request);
      rule = command ? commandShortcut(command) : null;
      if (!rule) throw new Error('This command cannot be allowed for good by its first word');
      if (!run.agentId) throw new Error('This run has no agent');
      agentName = (await allowCommandRule(tx, run.agentId, rule)).name;
    }
    if (budget) await resolveBudgetApproval(tx, run, id, decision, decidedBy);
    else if (routine) await resolveRoutineApproval(tx, run, id, decision, decidedBy);
    else {
      await tx
        .update(s.approvals)
        .set({ decision, decidedBy, resolvedAt: new Date() })
        .where(eq(s.approvals.id, id));
      await tx.insert(s.commands).values({
        runId: approval.runId,
        type: 'approval',
        payload: { approvalId: id, decision, ...(answers ? { answers } : {}) },
      });
    }
    // A deterministic source id keeps the event single under repeated decisions.
    await tx
      .insert(s.events)
      .values({
        id: randomUUID(),
        runId: run.id,
        sourceId: `approval:${id}`,
        sequence: 0,
        type: 'approval_resolved',
        data: {
          approvalId: id,
          kind: budget ? 'budget' : routine ? 'routine' : 'permission',
          decision,
          title: String(request.title ?? request.toolName ?? request.method ?? 'Request'),
          categories: budget || routine ? [] : classifyRequest(request),
          remembered,
          ...(rule ? { rule } : {}),
          ...(answers ? { answers } : {}),
          agentId: run.agentId,
          agentName,
        },
      })
      .onConflictDoNothing();
  });
}

/** #13: a run's decided approvals for its detail page; `decidedBy` null means no person decided. */
export async function decidedApprovals(runId: string) {
  const rows = await db
    .select({
      id: s.approvals.id,
      request: s.approvals.request,
      decision: s.approvals.decision,
      resolvedAt: s.approvals.resolvedAt,
      decidedBy: s.users.username,
      // Rows resolved before migration 0072 never recorded a decider.
      recorded: dsql<boolean>`coalesce(${s.approvals.resolvedAt} >= (SELECT applied_at FROM schema_migrations WHERE version = 72), true)`,
    })
    .from(s.approvals)
    .leftJoin(s.users, eq(s.users.id, s.approvals.decidedBy))
    .where(and(eq(s.approvals.runId, runId), not(isNull(s.approvals.decision))))
    .orderBy(s.approvals.resolvedAt);
  return rows.map(({ request, ...row }) => {
    const r = request as Record<string, unknown>;
    const preview = requestPreview(r);
    const title =
      preview.kind === 'command' && preview.body
        ? `${preview.title}: ${preview.body}`
        : String(r.title || preview.title);
    return { ...row, title };
  });
}

/**
 * Nothing on the runner waits for a budget approval. Allow clears the block so the next dispatch
 * reserves past the limit once; deny keeps the run waiting for the next period or a higher limit.
 */
async function resolveBudgetApproval(
  tx: Tx,
  run: typeof s.runs.$inferSelect,
  id: string,
  decision: 'allow' | 'deny',
  decidedBy: string | null,
) {
  if (run.status !== 'queued' || run.reason !== 'budget')
    throw new Error('Run is no longer waiting on its budget');
  await tx
    .update(s.approvals)
    .set({ decision, decidedBy, resolvedAt: new Date() })
    .where(eq(s.approvals.id, id));
  if (decision === 'allow')
    await tx
      .update(s.runs)
      .set({ reason: null, updatedAt: new Date() })
      .where(eq(s.runs.id, run.id));
}

/**
 * Cancels one run in its own transaction: a queued run ends here and its approvals are denied;
 * any other active run gets a cancel command for the runner.
 */
export async function cancelRun(id: string): Promise<'cancelled' | 'signalled' | 'finished'> {
  return db.transaction(async (tx) => {
    const [run] = await tx.select().from(s.runs).where(eq(s.runs.id, id)).for('update');
    if (!run) throw new Error('Run not found');
    if (terminal(run.status)) return 'finished';
    if (run.status === 'queued') {
      await dropRoutineTask(tx, run);
      await tx
        .update(s.runs)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(s.runs.id, id));
      await noteStartWithoutPlan(tx, id);
      // A run blocked by its budget may still have a card in the inbox.
      await tx
        .update(s.approvals)
        .set({ decision: 'deny', resolvedAt: new Date() })
        .where(and(eq(s.approvals.runId, id), isNull(s.approvals.decision)));
      return 'cancelled';
    }
    // One pending cancel is enough: a repeated cancel adds nothing.
    const [pending] = await tx
      .select({ id: s.commands.id })
      .from(s.commands)
      .where(
        and(
          eq(s.commands.runId, id),
          eq(s.commands.type, 'cancel'),
          eq(s.commands.status, 'pending'),
        ),
      );
    if (!pending)
      await tx.insert(s.commands).values({ runId: id, type: 'cancel', payload: { runId: id } });
    return 'signalled';
  });
}

/** The runner is online when its last heartbeat is under 20 s old. */
export const runnerOnline = (runner: { lastSeen?: string } | undefined, now = Date.now()) =>
  !!runner?.lastSeen && now - new Date(runner.lastSeen).getTime() < 20000;

// Transient wait reasons only: 'budget' is owned by blockRun()/allowBudget(). Writes only on change.
type WaitReason =
  'runner_offline' | 'slots_full' | 'agent_busy' | 'folder_busy' | 'provider_limit' | null;
const transientReason = dsql`(${s.runs.reason} IS NULL OR ${s.runs.reason} IN ('runner_offline','slots_full','agent_busy','folder_busy','provider_limit','extension'))`;
/**
 * The launch payload's code host part: an App (#8b) or a GitLab or Bitbucket sign-in (#77). With a
 * plain access token a run keeps the host's own sign-in.
 */
function runCodeHost(
  c: (Omit<CredentialCarrier, 'name'> & { name: string | null }) | null,
): Pick<RunInput, 'githubApp' | 'codeHost'> {
  if (!c?.name) return {};
  const { name, kind, credentialRef, sealed, keyId, appId, baseUrl } = c;
  if (kind === 'github_app')
    return { githubApp: { name, kind, credentialRef, sealed, keyId, appId } };
  if (c.credentialSource !== 'oauth' || !['gitlab_token', 'bitbucket_token'].includes(kind ?? ''))
    return {};
  return {
    codeHost: { name, kind, credentialRef, sealed, keyId, baseUrl, credentialSource: 'oauth' },
  };
}

const markWaiting = (tx: Tx, reason: WaitReason, only?: SQL) =>
  tx
    .update(s.runs)
    .set({ reason, waitingFor: null, updatedAt: new Date() })
    .where(
      and(
        eq(s.runs.status, 'queued'),
        transientReason,
        dsql`${s.runs.reason} IS DISTINCT FROM ${reason}`,
        only,
      ),
    );

/** #17: a queued run an extension holds, with its reason. A budget's own hold stays. */
const holdForExtension = (tx: Tx, id: string, waitingFor: string) =>
  tx
    .update(s.runs)
    .set({ reason: 'extension', waitingFor, updatedAt: new Date() })
    .where(
      and(
        eq(s.runs.id, id),
        transientReason,
        dsql`${s.runs.waitingFor} IS DISTINCT FROM ${waitingFor}`,
      ),
    );

/** Active (non-queued, non-terminal) runs per agent. */
const activeByAgent = async (tx: Tx) =>
  new Map(
    (
      await tx
        .select({ agentId: s.runs.agentId, count: dsql<number>`count(*)::int` })
        .from(s.runs)
        .where(inArray(s.runs.status, ['dispatching', 'running', 'waiting_approval']))
        .groupBy(s.runs.agentId)
    ).map((x) => [x.agentId, x.count]),
  );

/**
 * #158: whether a run would share its project's folder with a run that writes there. Only projects
 * whose runs work in place; the runner would refuse such a run, so it waits here instead. The
 * read-only branches of a parallel step share the folder; the OpenRouter loop never touches it.
 */
type FolderUse = { projectId: string; provider: string; input: unknown };
const usesFolder = (r: FolderUse) => r.provider !== 'openrouter';
const readsOnly = (r: FolderUse) => (r.input as { readOnly?: boolean } | null)?.readOnly === true;
export const folderTaken = (run: FolderUse, active: FolderUse[]) =>
  usesFolder(run) &&
  active.some(
    (a) => a.projectId === run.projectId && usesFolder(a) && !(readsOnly(run) && readsOnly(a)),
  );

/**
 * Launches queued runs into `settings.concurrency.maxRuns` slots, oldest first. A run whose agent
 * is at its `max_concurrent_runs` waits with reason 'agent_busy', one whose folder another run is
 * writing in with 'folder_busy' (#158), and the scan moves on. A run whose
 * budget has no room stays queued with reason 'budget' and is checked again every tick, so it never
 * starves the runs behind it and starts by itself once the period rolls over. Extensions (#17) may
 * hold a run with reason 'extension', add to its launch, or refuse it, which ends it as failed.
 */
export async function dispatch(now = new Date()) {
  const refused: { runId: string; error: string }[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(dsql`SELECT pg_advisory_xact_lock(765432)`);
    const online = new Set(
      [...(await runnerReports(tx))].filter(([, r]) => runnerOnline(r)).map(([id]) => id),
    );
    if (!online.size) return markWaiting(tx, 'runner_offline');
    const [{ count }] = await tx
      .select({ count: dsql<number>`count(*)::int` })
      .from(s.runs)
      .where(inArray(s.runs.status, ['dispatching', 'running', 'waiting_approval']));
    // A damaged value throws: dispatch fails closed and pg-boss retries the job.
    const [limitRow] = await tx.select().from(s.settings).where(eq(s.settings.key, 'concurrency'));
    let slots = concurrencySchema.parse(limitRow?.value ?? {}).maxRuns - count;
    if (slots <= 0) return markWaiting(tx, 'slots_full');
    const [switchRow] = await tx.select().from(s.settings).where(eq(s.settings.key, 'killSwitch'));
    const killSwitch = killSwitchSchema.parse(switchRow?.value ?? {});
    if (killSwitch.all) return markWaiting(tx, null);
    const ready = await tx
      .select({
        run: s.runs,
        path: s.projects.path,
        runnerId: s.projects.runnerId,
        runner: { name: s.runners.name, signInOwnerId: s.runners.signInOwnerId },
        setupCommand: s.projects.setupCommand,
        fetchBase: s.projects.fetchBase,
        runInPlace: s.projects.runInPlace,
        // #8b: a GitHub App picked as the project's code host gives the run its own token; #77: a
        // GitLab or Bitbucket sign-in lends it the connected account's.
        codeHost: {
          name: s.connections.name,
          credentialRef: s.connections.credentialRef,
          sealed: s.connections.sealedSecret,
          keyId: s.connections.keyId,
          appId: s.connections.appId,
          kind: s.connections.kind,
          baseUrl: s.connections.baseUrl,
          credentialSource: s.connections.credentialSource,
        },
        departmentId: s.agents.departmentId,
        agentCap: s.agents.maxConcurrentRuns,
        suggestNotes: s.agents.suggestNotes,
        goal: { title: s.goals.title, description: s.goals.description },
      })
      .from(s.runs)
      .innerJoin(s.projects, eq(s.projects.id, s.runs.projectId))
      .innerJoin(s.runners, eq(s.runners.id, s.projects.runnerId))
      .leftJoin(s.agents, eq(s.agents.id, s.runs.agentId))
      .leftJoin(s.tasks, eq(s.tasks.id, s.runs.taskId))
      .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
      .leftJoin(s.connections, eq(s.connections.id, s.projects.codeHostConnectionId))
      // #158: nothing starts before the runner made the project's folder.
      .where(and(eq(s.runs.status, 'queued'), eq(s.projects.folderStatus, 'ready')))
      .orderBy(s.runs.createdAt)
      .limit(50)
      .for('update', { of: s.runs, skipLocked: true });
    const busyAgents = await activeByAgent(tx);
    const inFolders: FolderUse[] = await tx
      .select({ projectId: s.runs.projectId, provider: s.runs.provider, input: s.runs.input })
      .from(s.runs)
      .innerJoin(s.projects, eq(s.projects.id, s.runs.projectId))
      .where(
        and(
          eq(s.projects.runInPlace, true),
          inArray(s.runs.status, ['dispatching', 'running', 'waiting_approval']),
        ),
      );
    // #100: a sign-in at its plan limit holds its runs until the reset; the others still launch.
    const limited = await heldRuns(
      tx,
      ready.map((x) => x.run.id),
      now,
    );
    const busyRuns: string[] = [];
    const folderRuns: string[] = [];
    const offlineRuns: string[] = [];
    const limitedRuns: string[] = [];
    const extensionRuns: string[] = [];
    for (const {
      run,
      path,
      runnerId,
      runner,
      setupCommand,
      fetchBase,
      runInPlace,
      codeHost,
      departmentId,
      agentCap,
      suggestNotes,
      goal,
    } of ready) {
      if (slots <= 0) break;
      if (run.reason === 'confirm') continue;
      // Only this run waits: runs for online runners behind it still launch.
      if (!online.has(runnerId)) {
        offlineRuns.push(run.id);
        continue;
      }
      if (limited.has(run.id)) {
        limitedRuns.push(run.id);
        continue;
      }
      // Checked before reserve() so a held or busy run never gets a budget card.
      if (heldBy(killSwitch, { agentId: run.agentId, departmentId })) continue;
      const agentActive = busyAgents.get(run.agentId) ?? 0;
      if (run.agentId && agentCap !== null && agentActive >= agentCap) {
        busyRuns.push(run.id);
        continue;
      }
      if (runInPlace && folderTaken(run, inFolders)) {
        folderRuns.push(run.id);
        continue;
      }
      const { id, projectId, taskId, agentId, provider } = run;
      // #272: the project's runner or its sign-in's owner may have changed since the run was queued.
      const { connection } = run.input as { connection?: { kind?: string } | null };
      const unpaid =
        agentId && signInRefusal(paidBy(connection?.kind, provider), runner, run.startedBy);
      if (unpaid) {
        refused.push({ runId: id, error: unpaid });
        continue;
      }
      const start = await askExtensions(tx, { id, projectId, taskId, agentId, provider, runnerId });
      if (!('add' in start)) {
        extensionRuns.push(id);
        await holdForExtension(tx, id, 'hold' in start ? start.hold : start.refuse);
        if ('refuse' in start) refused.push({ runId: id, error: start.refuse });
        continue;
      }
      const budget = await reserve(tx, run, now);
      if (!budget.ok) {
        await blockRun(tx, run, budget.budget, budget.cap);
        continue;
      }
      await expireBudgetApprovals(tx, run.id);
      const {
        platformTokenHash: _,
        notes: _n,
        ...input
      } = run.input as Record<string, unknown> & { instructions?: string; ceoContext?: string };
      const notes = await notesForRun(tx, run);
      // The goal is read at launch, so a run carries the task's goal as it is when it starts.
      const asked = isPlanRun(input) ? `${run.prompt}\n\n${PLAN_FIRST_PROMPT}` : run.prompt;
      // A chat with the CEO shows the user's own text only; what the CEO must know goes in front here.
      const { ceoContext, ...launchInput } = input;
      const told = ceoContext ? `${ceoContext}\n\nUser message:\n${asked}` : asked;
      const prompt = goal ? `${goalContextLine(goal)}\n\n${told}` : told;
      const payload = {
        ...launchInput,
        id: run.id,
        path,
        provider: run.provider,
        prompt,
        // #191: after the agent's own instructions, which stay as they are for the provider cache.
        ...(notes.length ? { instructions: withNotes(input.instructions ?? '', notes) } : {}),
        ...(suggestNotes ? { suggestNotes } : {}),
        ...(setupCommand ? { setupCommand } : {}),
        ...(runInPlace ? { runInPlace } : {}),
        ...runCodeHost(codeHost),
        // #7: any code host connection may read for the fetch, a plain access token too.
        ...(fetchBase && !runInPlace
          ? { fetchBase: { connection: codeHost?.name ? codeHost : null } }
          : {}),
      };
      Object.assign(payload, withAdditions(payload as Partial<RunInput>, start.add));
      // shortcut: the launch command row holds the token until the run ends; it is refused after.
      const platform = mintPlatformToken();
      await tx.insert(s.commands).values({
        runId: run.id,
        type: 'launch',
        payload: { ...payload, budgetCapUsd: budget.cap, platformToken: platform.token },
      });
      await tx
        .update(s.runs)
        .set({
          status: 'dispatching',
          reason: null,
          waitingFor: null,
          updatedAt: new Date(),
          input: {
            ...input,
            ...(notes.length ? { notes } : {}),
            platformTokenHash: platform.hash,
          },
        })
        .where(eq(s.runs.id, run.id));
      slots--;
      if (run.agentId) busyAgents.set(run.agentId, agentActive + 1);
      if (runInPlace) inFolders.push(run);
    }
    // Runs still queued were past the break (no slot), busy, offline, or held/budget (cleared/untouched).
    if (busyRuns.length) await markWaiting(tx, 'agent_busy', inArray(s.runs.id, busyRuns));
    if (folderRuns.length) await markWaiting(tx, 'folder_busy', inArray(s.runs.id, folderRuns));
    if (offlineRuns.length)
      await markWaiting(tx, 'runner_offline', inArray(s.runs.id, offlineRuns));
    if (limitedRuns.length)
      await markWaiting(tx, 'provider_limit', inArray(s.runs.id, limitedRuns));
    const parked = [...busyRuns, ...folderRuns, ...offlineRuns, ...limitedRuns, ...extensionRuns];
    await markWaiting(
      tx,
      slots <= 0 ? 'slots_full' : null,
      parked.length ? not(inArray(s.runs.id, parked)) : undefined,
    );
  });
  // After the commit: a failed status also ends the task's work, its approvals and the workflow step.
  for (const { runId, error } of refused)
    await ingest({
      id: randomUUID(),
      runId,
      sourceId: `refused:${runId}`,
      sequence: 0,
      type: 'status',
      data: { status: 'failed', error },
      at: new Date().toISOString(),
    });
}

/** Cursor just before the N newest events, so `cursor > result` returns exactly those N (or fewer). */
export async function tailStartCursor(tail: number): Promise<number> {
  const rows = await db
    .select({ cursor: s.events.cursor })
    .from(s.events)
    .orderBy(desc(s.events.cursor))
    .limit(tail + 1);
  return rows.length > tail ? rows[tail].cursor : 0;
}
