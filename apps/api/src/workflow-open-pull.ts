import type { TransactionSql } from 'postgres';
import {
  openPullCommandSchema,
  pullRequestText,
  redact,
  type CredentialCarrier,
  type OpenPullCommand,
} from '@crewfloor/shared';
import { db } from './db.js';
import { finalAnswer, recordedHandoff } from './run-result.js';
import type { MergeStep } from './workflow-merge.js';
import { askInbox, recordHandoff, type Instance } from './workflow-steps.js';

type OpenPull = Omit<OpenPullCommand, 'runId'> & { sourceRunId: string };
type Task = { id: string; title: string; external_url: string | null };

/** Hands the push and the pull request to the host runner, which holds the credentials (#279). */
export async function queueOpenPull(tx: TransactionSql, runId: string, open: OpenPull) {
  const payload = openPullCommandSchema.parse({ ...open, runId });
  await tx`UPDATE runs SET status='running', reason=NULL, updated_at=now() WHERE id=${runId}`;
  await tx`INSERT INTO commands(run_id,type,payload) VALUES(${runId}, 'open-pull', ${tx.json(payload)})`;
}

/** As for a merge: a GitHub source's own connection, else the project's code host connection. */
async function connectionFor(tx: TransactionSql, taskId: string, projectId: string) {
  const [row] = await tx<CredentialCarrier[]>`SELECT c.name, c.kind, c.app_id AS "appId",
      c.credential_ref AS "credentialRef", encode(c.sealed_secret,'base64') AS sealed,
      c.key_id AS "keyId", c.base_url AS "baseUrl", c.credential_source AS "credentialSource"
    FROM tasks t JOIN task_sources s ON s.id = t.source_id
    JOIN projects p ON p.id = ${projectId}
    JOIN connections c ON c.id = coalesce(
      CASE WHEN s.kind = 'github' THEN s.connection_id END, p.code_host_connection_id)
    WHERE t.id=${taskId}`;
  return row ? { ...row } : null;
}

/** What the pull request says: the summary of the step before it, else the end of its reply. */
async function summaryOf(tx: TransactionSql, runId: string) {
  const [run] = await tx`SELECT report->>'summary' AS summary FROM runs WHERE id=${runId}`;
  const summary = run?.summary || (await recordedHandoff(db, runId))?.summary;
  return redact(summary || (await finalAnswer(db, runId))) as string;
}

/**
 * #279: starts an `open_pr` step. Like a merge step it runs no agent: its run carries the command
 * for the runner, and ends with the link that later steps, comments and the merge step use. Trying
 * it again after a failure sends the same text.
 */
export async function startOpenPull(
  tx: TransactionSql,
  inst: Instance,
  task: Task,
  step: MergeStep,
  review: string | null,
) {
  if (!inst.current_run_id || !inst.worktree)
    throw new Error('A step that opens the pull request needs a step before it that does the work');
  const [prior] =
    await tx`SELECT input, outcome, verdict FROM runs WHERE id=${inst.current_run_id}`;
  const again = prior!.input.openPull as OpenPull | undefined;
  const sourceRunId = again?.sourceRunId ?? inst.current_run_id;
  const open: OpenPull = {
    sourceRunId,
    worktree: inst.worktree,
    connection: await connectionFor(tx, task.id, step.project_id),
    ...(again
      ? { title: again.title, body: again.body }
      : pullRequestText(
          { title: redact(task.title) as string, url: task.external_url },
          await summaryOf(tx, sourceRunId),
        )),
  };
  const input = { openPull: open, workflowInstanceId: inst.id, stepId: step.id };
  // The result of the work goes along, so a merge step right after this one still sees it.
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,status,reason,started_by,outcome,verdict)
    VALUES(${step.project_id},${task.id},'claude','Open the pull request',${tx.json(input)},
      'queued',${review ? 'confirm' : null},${inst.started_by},${prior!.outcome},${prior!.verdict})
    RETURNING id`;
  if (review)
    await askInbox(tx, run!.id, {
      action: 'start_step',
      instanceId: inst.id,
      stepName: step.name,
      taskTitle: task.title,
      reason: null,
      title: review,
    });
  else await queueOpenPull(tx, run!.id, open);
  await recordHandoff(tx, inst, step, run!.id, null, 'fixed', null, null, true);
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL,
    current_run_id=${run!.id}, updated_at=now() WHERE id=${inst.id}`;
}
