import type { TransactionSql } from 'postgres';
import {
  CHECKS_PENDING,
  githubSourceConfigSchema,
  targetName,
  transitionSchema,
  parseChangeRequestUrl,
  outcomeOfVerdict,
  parseOutcome,
  revertCheckCommandSchema,
  revertReportSchema,
  type MergeCommand,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { codeHostCredential, gitlabBases } from './code-host.js';
import { runnerOnline } from './service.js';
import { anyPullRequestUrl, finalAnswer, pullRequestUrl, recordedHandoff } from './run-result.js';
import { feedbackRequest } from './merge-feedback.js';
import { askInbox, escalate, recordHandoff, type Instance } from './workflow-steps.js';

export type MergeStep = { id: string; name: string; project_id: string; transition: unknown };
type MergeRun = Omit<MergeCommand, 'runId' | 'trustHead'>;
/** No step of the instance printed a pull request link (of the task's repository). */
export class NoPullRequestError extends Error {}

/** Hands the merge to the host runner, which holds the GitHub token (#49). */
export async function queueMerge(
  tx: TransactionSql,
  runId: string,
  merge: MergeRun,
  trustHead: boolean,
) {
  await tx`UPDATE runs SET status='running', reason=NULL, updated_at=now() WHERE id=${runId}`;
  await tx`INSERT INTO commands(run_id,type,payload) VALUES(${runId}, 'merge-pr', ${tx.json({ ...merge, runId, trustHead })})`;
}

/** #178: asks the runner what a pull request needs, for a person who sends it back. No merge. */
export async function queueFeedback(tx: TransactionSql, runId: string, merge: MergeRun) {
  await tx`UPDATE runs SET status='running', reason=NULL, updated_at=now() WHERE id=${runId}`;
  // A person decides again, so comments an earlier round handed on go along too.
  const feedback = { bots: merge.feedback?.bots ?? [], seen: [] };
  const payload = { ...merge, feedback, runId, trustHead: false };
  await tx`INSERT INTO commands(run_id,type,payload) VALUES(${runId}, 'pr-feedback', ${tx.json(payload)})`;
}

/**
 * Which pull request the gate merges. A retry after a refusal reuses the merge run's own; a task
 * from a GitHub source takes its repository's link (#49); any other task (#69) takes the latest
 * pull/merge request link of any code host (#74), and the runner checks it is the project's `origin`. The link is looked for in
 * the previous step first, then in the instance's earlier step runs, newest first: a reviewer
 * that names the pull request only as "#412" leaves it in the Developer's run. #279: a pull
 * request a step of Crewfloor opened comes before all of them.
 */
async function mergeTarget(
  tx: TransactionSql,
  runId: string,
  instanceId: string,
  github: { owner: string; repo: string } | null,
) {
  const [previous] = await tx`SELECT input FROM runs WHERE id=${runId}`;
  const done = previous.input.merge;
  if (done)
    return {
      host: (done.host ?? 'github') as MergeCommand['host'],
      ...(done.baseUrl ? { baseUrl: String(done.baseUrl) } : {}),
      owner: String(done.owner),
      repo: String(done.repo),
      number: Number(done.number),
      checkRemote: done.checkRemote === true,
    };
  const earlier = await tx<{ id: string; opened: boolean }[]>`SELECT id,
      input ? 'openPull' AND status = 'completed' AS opened FROM runs
    WHERE input->>'workflowInstanceId' = ${instanceId} ORDER BY created_at DESC, id DESC`;
  // #279: the pull request Crewfloor opened wins over any link an agent wrote about.
  const opened = earlier.filter((r) => r.opened).map((r) => r.id);
  const runs = [...new Set([...opened, runId, ...earlier.map((r) => r.id)])];
  const first = async (find: (id: string) => Promise<string | null>) => {
    for (const id of runs) {
      const url = await find(id);
      if (url) return url;
    }
    return null;
  };
  if (github) {
    const url = await first((id) => pullRequestUrl(db, id, github.owner, github.repo));
    if (!url)
      throw new NoPullRequestError(
        `No pull request of ${github.owner}/${github.repo} was found in the workflow's steps`,
      );
    return {
      host: 'github' as const,
      ...github,
      number: Number(url.split('/').at(-1)),
      checkRemote: false,
    };
  }
  const gitlab = await gitlabBases(tx);
  const link = await first((id) => anyPullRequestUrl(db, id, gitlab));
  const parsed = link && parseChangeRequestUrl(link, gitlab);
  if (!parsed)
    throw new NoPullRequestError("No pull request link was found in the workflow's steps");
  return { ...parsed, checkRemote: true };
}

/** The pull request the instance works on and the credential for it, for the gate and comments. */
export async function instancePull(
  tx: TransactionSql,
  runId: string,
  instanceId: string,
  taskId: string,
  projectId: string,
) {
  const [source] = await tx`SELECT s.kind, s.config, s.connection_id FROM tasks t
    JOIN task_sources s ON s.id = t.source_id WHERE t.id=${taskId}`;
  const github =
    source.kind === 'github' ? githubSourceConfigSchema.safeParse(source.config) : null;
  const target = await mergeTarget(tx, runId, instanceId, github?.success ? github.data : null);
  // A GitHub source merges with its own connection (#49); anything else with the project's (#75).
  const [sourceConnection] =
    github?.success && source.connection_id
      ? await tx<
          NonNullable<MergeRun['connection']>[]
        >`SELECT name, kind, app_id AS "appId", credential_ref AS "credentialRef",
        encode(sealed_secret,'base64') AS sealed, key_id AS "keyId"
        FROM connections WHERE id=${source.connection_id}`
      : [];
  const connection: MergeRun['connection'] =
    sourceConnection ?? (await codeHostCredential(tx, projectId, target));
  return { target, connection };
}

/**
 * Starts a `merge_gate` step. The step gets a run like any other, so hand-offs, inbox items and
 * "try again" work unchanged; the runner executes it. `auto_after_review` with a `pass` verdict
 * merges at once; anything else (policy `human`, no verdict, a person restarting the step after a
 * refusal) waits for an inbox answer, and an allowed merge takes the pull request's current head.
 * #66: a retry while waiting for checks merges at once, with the head rule of the attempt before it.
 */
export async function startMerge(
  tx: TransactionSql,
  inst: Instance,
  task: { id: string; title: string },
  step: MergeStep,
  human: boolean,
  // #106: the reviewing step's report asks a person first (its `review_if` lists are not empty).
  review: string | null = null,
) {
  if (!inst.current_run_id)
    throw new Error('A merge step needs a step before it that opens the pull request');
  const { target, connection } = await instancePull(
    tx,
    inst.current_run_id,
    inst.id,
    task.id,
    step.project_id,
  );
  const [project] = await tx`SELECT merge_policy, merge_method, required_checks,
    review_bots, checks_timeout_minutes FROM projects WHERE id=${step.project_id}`;
  // #66: the instance waited for checks; a person's restart (human) starts a fresh wait instead.
  const retry = !human && inst.status === 'waiting' && inst.reason === 'checks';
  const [attempt] = retry
    ? await tx`SELECT (payload->>'trustHead')::boolean AS "trustHead" FROM commands
        WHERE run_id=${inst.current_run_id} AND type='merge-pr' ORDER BY created_at DESC LIMIT 1`
    : [];
  if (!retry)
    await tx`UPDATE workflow_instances SET checks_deadline=NULL, retry_at=NULL WHERE id=${inst.id}`;
  // #106: the status advance() stored on the step run before it (a verdict before #106).
  const [prior] = await tx`SELECT outcome, verdict FROM runs WHERE id=${inst.current_run_id}`;
  const passed =
    prior?.outcome === 'success' ||
    (prior?.outcome == null &&
      (prior?.verdict === 'pass' ||
        outcomeOfVerdict((await recordedHandoff(db, inst.current_run_id))?.verdict) === 'success' ||
        parseOutcome(await finalAnswer(db, inst.current_run_id)) === 'success'));
  // A person who restarts the step after a refusal has just decided; a person who answered "Merge?" too.
  const auto =
    human || retry || (project.merge_policy === 'auto_after_review' && passed && !review);
  const trustHead = human || (retry && attempt?.trustHead === true);
  const { host, owner, repo, number, checkRemote } = target;
  const work = transitionSchema.parse(step.transition).on_needs_work;
  const merge: MergeRun = {
    host,
    baseUrl: target.baseUrl ?? null,
    owner,
    repo,
    number,
    method: project.merge_method,
    requiredChecks: project.required_checks,
    connection,
    worktree: inst.worktree,
    waitForChecks: project.checks_timeout_minutes > 0,
    checkRemote,
    // #178: only GitHub can tell what a pull request needs; elsewhere the step stops with a card.
    feedback:
      work && host === 'github' ? await feedbackRequest(tx, inst.id, project.review_bots) : null,
  };
  const input = { merge, workflowInstanceId: inst.id, stepId: step.id };
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,status,reason,started_by)
    VALUES(${step.project_id},${task.id},'claude',${`Merge pull request #${number}`},${tx.json(input)},
      'queued',${auto ? null : 'confirm'},${inst.started_by}) RETURNING id`;
  if (auto) await queueMerge(tx, run.id, merge, trustHead);
  else
    await askInbox(tx, run.id, {
      action: 'start_step',
      instanceId: inst.id,
      stepName: step.name,
      taskTitle: task.title,
      reason: null,
      ...(merge.feedback && work ? { sendBackTo: targetName(work)! } : {}),
      title: review ? `${review}: merge PR #${number}?` : `Merge PR #${number}?`,
    });
  await recordHandoff(tx, inst, step, run.id, null, 'fixed');
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL,
    retry_at=NULL, current_run_id=${run.id}, updated_at=now() WHERE id=${inst.id}`;
}

/**
 * #66: the merge run found checks still running (nothing red). Before the deadline (the first
 * such answer plus the project's timeout) the instance waits `checks` and phase 3 of the workflow
 * tick starts the merge step again a minute later; after it, it stops for a person like any
 * failed merge, with the checks named. The task keeps its status while waiting.
 */
export async function waitForChecks(tx: TransactionSql, instanceId: string, error: string) {
  const [row] = await tx`SELECT i.checks_deadline AS deadline, p.checks_timeout_minutes AS minutes,
      now() AS now
    FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
    JOIN projects p ON p.id = w.project_id WHERE i.id=${instanceId}`;
  const now = row.now as Date;
  const deadline = (row.deadline as Date | null) ?? new Date(now.getTime() + row.minutes * 60000);
  const pending = error.slice(CHECKS_PENDING.length);
  if (now >= deadline) {
    await tx`UPDATE workflow_instances SET checks_deadline=NULL, retry_at=NULL WHERE id=${instanceId}`;
    return escalate(
      tx,
      instanceId,
      'waiting',
      'step_failed',
      `Checks still running after ${row.minutes} min: ${pending}`,
    );
  }
  await tx`UPDATE workflow_instances SET status='waiting', reason='checks',
    error=${`Waiting for checks: ${pending}`}, checks_deadline=${deadline},
    retry_at=now() + interval '60 seconds', updated_at=now() WHERE id=${instanceId}`;
}

/**
 * Asks the host runner (which holds the GitHub token) whether merged pull requests were reverted
 * (#174): at most one pending `check-reverts` command, at most 50 completed merge runs, never-checked
 * first, then merges of the last 30 days not checked for an hour. False when the runner is offline.
 */
export async function revertCheckTick() {
  return sql.begin(async (tx) => {
    const [runner] = await tx`SELECT value FROM settings WHERE key='runner'`;
    if (!runnerOnline(runner?.value)) return false;
    const [pending] =
      await tx`SELECT 1 FROM commands WHERE type='check-reverts' AND status='pending' LIMIT 1`;
    if (pending) return true;
    // The connection is read again by name, so a replaced key or variable applies to old merges.
    const due = await tx`SELECT r.id, r.input->'merge' AS merge, CASE WHEN c.id IS NOT NULL THEN
        json_build_object('name', c.name, 'credentialRef', c.credential_ref,
          'sealed', encode(c.sealed_secret,'base64'), 'keyId', c.key_id, 'credentialSource', c.credential_source,
          'baseUrl', c.base_url, 'kind', c.kind, 'appId', c.app_id) END AS connection
      FROM runs r LEFT JOIN connections c ON c.name = r.input->'merge'->'connection'->>'name'
      WHERE r.input ? 'merge' AND r.status='completed' AND r.reverted_by IS NULL
        AND (r.revert_checked_at IS NULL OR (r.created_at > now() - interval '30 days'
          AND r.revert_checked_at < now() - interval '1 hour'))
      ORDER BY r.revert_checked_at NULLS FIRST, r.created_at DESC LIMIT 50`;
    if (!due.length) return true;
    const payload = revertCheckCommandSchema.parse({
      merges: due.map(({ id, merge, connection }) => ({
        runId: id,
        host: merge.host ?? 'github',
        baseUrl: merge.baseUrl ?? null,
        owner: merge.owner,
        repo: merge.repo,
        number: merge.number,
        connection: connection ?? merge.connection ?? null,
      })),
    });
    await tx`INSERT INTO commands(type,payload) VALUES('check-reverts', ${tx.json(payload)})`;
    return true;
  });
}

/** Stores the runner's revert answers; repeating a report changes nothing, a first revert stays. */
export async function applyRevertReport(raw: unknown) {
  for (const { runId, revertedBy } of revertReportSchema.parse(raw).checked)
    await sql`UPDATE runs SET revert_checked_at=now(), reverted_by=coalesce(reverted_by, ${revertedBy})
      WHERE id=${runId} AND input ? 'merge'`;
}
