import type { TransactionSql } from 'postgres';
import {
  githubSourceConfigSchema,
  parseVerdict,
  revertCheckCommandSchema,
  revertReportSchema,
  type MergeCommand,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { runnerOnline } from './service.js';
import { finalAnswer, pullRequestUrl, recordedHandoff } from './run-result.js';
import { askInbox, recordHandoff, type Instance } from './workflow-steps.js';

export type MergeStep = { id: string; name: string; project_id: string };
type MergeRun = Omit<MergeCommand, 'runId' | 'trustHead'>;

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

/**
 * Starts a `merge_gate` step. The step gets a run like any other, so hand-offs, inbox items and
 * "try again" work unchanged; the runner executes it. `auto_after_review` with a `pass` verdict
 * merges at once; anything else (policy `human`, no verdict, a person restarting the step after a
 * refusal) waits for an inbox answer, and an allowed merge takes the pull request's current head.
 */
export async function startMerge(
  tx: TransactionSql,
  inst: Instance,
  task: { id: string; title: string },
  step: MergeStep,
  human: boolean,
) {
  if (!inst.current_run_id)
    throw new Error('A merge step needs a step before it that opens the pull request');
  const [source] = await tx`SELECT s.kind, s.config, s.connection_id FROM tasks t
    JOIN task_sources s ON s.id = t.source_id WHERE t.id=${task.id}`;
  const github =
    source.kind === 'github' ? githubSourceConfigSchema.safeParse(source.config) : null;
  if (!github?.success) throw new Error('A merge step needs a task from a GitHub source');
  const { owner, repo } = github.data;
  // Trying again after a refusal: the previous run is the merge run, which knows its pull request.
  const [previous] = await tx`SELECT input FROM runs WHERE id=${inst.current_run_id}`;
  const url = previous.input.merge
    ? `https://github.com/${owner}/${repo}/pull/${previous.input.merge.number}`
    : await pullRequestUrl(db, inst.current_run_id, owner, repo);
  if (!url) throw new Error(`No pull request of ${owner}/${repo} was found in the previous step`);
  const [connection] = source.connection_id
    ? await tx<
        NonNullable<MergeRun['connection']>[]
      >`SELECT name, credential_ref AS "credentialRef",
        encode(sealed_secret,'base64') AS sealed, key_id AS "keyId"
        FROM connections WHERE id=${source.connection_id}`
    : [];
  const [project] =
    await tx`SELECT merge_policy, merge_method, required_checks FROM projects WHERE id=${step.project_id}`;
  const verdict =
    (await recordedHandoff(db, inst.current_run_id))?.verdict ??
    parseVerdict(await finalAnswer(db, inst.current_run_id));
  // A person who restarts the step after a refusal has just decided; a person who answered "Merge?" too.
  const auto = human || (project.merge_policy === 'auto_after_review' && verdict === 'pass');
  const number = Number(url.split('/').at(-1));
  const merge: MergeRun = {
    owner,
    repo,
    number,
    method: project.merge_method,
    requiredChecks: project.required_checks,
    connection: connection ?? null,
    worktree: inst.worktree,
  };
  const input = { merge, workflowInstanceId: inst.id, stepId: step.id };
  const [run] = await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,status,reason)
    VALUES(${step.project_id},${task.id},'claude',${`Merge pull request #${number}`},${tx.json(input)},
      'queued',${auto ? null : 'confirm'}) RETURNING id`;
  if (auto) await queueMerge(tx, run.id, merge, human);
  else
    await askInbox(tx, run.id, {
      action: 'start_step',
      instanceId: inst.id,
      stepName: step.name,
      taskTitle: task.title,
      reason: null,
      title: `Merge PR #${number}?`,
    });
  await recordHandoff(tx, inst, step, run.id, null, 'fixed');
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL,
    current_run_id=${run.id}, updated_at=now() WHERE id=${inst.id}`;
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
          'sealed', encode(c.sealed_secret,'base64'), 'keyId', c.key_id) END AS connection
      FROM runs r LEFT JOIN connections c ON c.name = r.input->'merge'->'connection'->>'name'
      WHERE r.input ? 'merge' AND r.status='completed' AND r.reverted_by IS NULL
        AND (r.revert_checked_at IS NULL OR (r.created_at > now() - interval '30 days'
          AND r.revert_checked_at < now() - interval '1 hour'))
      ORDER BY r.revert_checked_at NULLS FIRST, r.created_at DESC LIMIT 50`;
    if (!due.length) return true;
    const payload = revertCheckCommandSchema.parse({
      merges: due.map(({ id, merge, connection }) => ({
        runId: id,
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
