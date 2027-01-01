import { eq, sql as dsql } from 'drizzle-orm';
import {
  CHANGE_REQUEST_URL_PATTERN,
  parseChangeRequestUrl,
  githubSourceConfigSchema,
  handoffSchema,
  handoffText,
  joinHandoff,
  outcomeOfVerdict,
  parseOutcome,
  parseReportList,
  redact,
  reportListNames,
  stepReportSchema,
  type StoredReport,
  type Transition,
} from '@crewfloor/shared';
import type { Tx } from './db.js';
import { feedbackText, mergeFeedback } from './merge-feedback.js';
import * as s from './schema.js';
import { enqueueOutbox } from './task-sources.js';

const ANSWER_TAIL = 3000;
const BODY_MAX = 4000;
const REPLY_MAX = 20_000;

/** Source id of a run's one recorded platform hand-off (a `message` event of kind `handoff`). */
export const handoffSource = (runId: string) => `platform:handoff:${runId}`;

/** The hand-off the run recorded with the platform `handoff` tool, or null. */
export async function recordedHandoff(tx: Pick<Tx, 'execute'>, runId: string) {
  const rows = await tx.execute<{ data: Record<string, unknown> }>(dsql`
    SELECT data FROM events WHERE source_id = ${handoffSource(runId)} AND sequence = 0`);
  if (!rows[0]) return null;
  const { kind: _, text: summary, ...rest } = rows[0].data;
  return handoffSchema.parse({ ...rest, summary });
}

/**
 * #106: the report a Claude run returned as structured output (the runner records it as a
 * `message` event of kind `report`), or null. An invalid one counts as none.
 */
export async function structuredReport(tx: Pick<Tx, 'execute'>, runId: string) {
  const rows = await tx.execute<{ report: unknown }>(dsql`
    SELECT data->'report' AS report FROM events
    WHERE run_id = ${runId} AND type = 'message' AND data->>'kind' = 'report'
    ORDER BY at DESC, sequence DESC LIMIT 1`);
  const parsed = rows[0] ? stepReportSchema.safeParse(rows[0].report) : null;
  return parsed?.success ? parsed.data : null;
}

/**
 * #106: the step's report, from the most to the least reliable channel: structured output, the
 * platform `handoff` tool (its `status`, else its verdict), a status line in the final answer.
 * Null when none names a status.
 */
export async function stepReport(
  tx: Pick<Tx, 'execute'>,
  runId: string,
  transition: Transition | null,
): Promise<StoredReport | null> {
  const structured = await structuredReport(tx, runId);
  if (structured) return { ...structured, source: 'structured' };
  const handoff = await recordedHandoff(tx, runId);
  const status = handoff ? (handoff.status ?? outcomeOfVerdict(handoff.verdict)) : null;
  if (handoff && status)
    return {
      status,
      summary: handoff.summary,
      warnings: handoff.warnings ?? [],
      assumptions: handoff.assumptions ?? [],
      questions: handoff.questions ?? [],
      artifacts: handoff.artifacts ?? [],
      source: 'handoff',
    };
  const answer = await finalAnswer(tx, runId, REPLY_MAX);
  const parsed = parseOutcome(answer, transition);
  if (!parsed) return null;
  const lists = Object.fromEntries(reportListNames.map((n) => [n, parseReportList(answer, n)]));
  return {
    status: parsed,
    summary: null,
    warnings: lists.warnings!,
    assumptions: lists.assumptions!,
    questions: lists.questions!,
    artifacts: [],
    source: 'text',
  };
}

/**
 * What the next step gets as `{{handoff}}`: a structured report (with the reply before it), else
 * the recorded hand-off, else the final answer.
 */
export async function handoffFor(tx: Pick<Tx, 'execute'>, runId: string): Promise<string> {
  // #139: a branch run of a parallel step hands on what every branch of that visit reported.
  const group = await tx.execute<{ branch: string; runId: string }>(dsql`
    SELECT b2.branch, b2.run_id AS "runId" FROM workflow_branch_runs b
    JOIN workflow_branch_runs b2 ON b2.instance_id = b.instance_id AND b2.step_id = b.step_id
      AND b2.depth = b.depth
    WHERE b.run_id = ${runId} ORDER BY b2.position`);
  if (!group.length) return runHandoff(tx, runId);
  const parts = [];
  for (const g of group) parts.push({ branch: g.branch, text: await runHandoff(tx, g.runId) });
  return joinHandoff(parts);
}

/** #279: the run whose work a step opened the pull request for, or null for any other run. */
async function openPullSource(tx: Pick<Tx, 'execute'>, runId: string) {
  const rows = await tx.execute<{ source: string | null }>(dsql`
    SELECT input->'openPull'->>'sourceRunId' AS source FROM runs WHERE id = ${runId}`);
  return rows[0]?.source ?? null;
}

/** One run's hand-off: its report and reply, its recorded hand-off, or its final answer. */
async function runHandoff(tx: Pick<Tx, 'execute'>, runId: string): Promise<string> {
  // #178: a merge run hands on what its pull request needs.
  const feedback = await mergeFeedback(tx, runId);
  if (feedback) return feedbackText(feedback);
  // #279: a step that opened the pull request adds its link to what it was handed.
  const source = await openPullSource(tx, runId);
  if (source)
    return [await finalAnswer(tx, runId), await handoffFor(tx, source)]
      .filter(Boolean)
      .join('\n\n');
  const structured = await structuredReport(tx, runId);
  if (structured) {
    const answer = await finalAnswer(tx, runId);
    return [handoffText(structured), answer && `Reply:\n${answer}`].filter(Boolean).join('\n\n');
  }
  const recorded = await recordedHandoff(tx, runId);
  return recorded ? handoffText(recorded) : finalAnswer(tx, runId);
}

/**
 * The root agent's text after its last tool call, in event order, bounded to its last `max`
 * characters. Platform messages (progress, comment, hand-off) carry a `kind` and are left out.
 */
export async function finalAnswer(tx: Pick<Tx, 'execute'>, runId: string, max = ANSWER_TAIL) {
  const rows = await tx.execute<{ answer: string | null }>(dsql`
    WITH last_tool AS (SELECT at, sequence FROM events WHERE run_id = ${runId} AND type = 'tool'
      ORDER BY at DESC, sequence DESC LIMIT 1)
    SELECT string_agg(e.data->>'text', '' ORDER BY e.at, e.sequence) AS answer FROM events e
    WHERE e.run_id = ${runId} AND e.type = 'message' AND e.data->>'parentToolUseId' IS NULL
      AND e.data->>'kind' IS NULL
      AND NOT EXISTS (SELECT 1 FROM last_tool t WHERE (e.at, e.sequence) <= (t.at, t.sequence))`);
  const answer = rows[0]?.answer?.trim() ?? '';
  return answer.length > max ? '…' + answer.slice(-max) : answer;
}

/** Stores the final answer on the run at its terminal status, so a chat outlives event retention. */
export async function storeReply(tx: Tx, runId: string) {
  // Redaction can lengthen a line, so the bound applies after it.
  const reply = (redact(await finalAnswer(tx, runId, REPLY_MAX)) as string).slice(-REPLY_MAX);
  await tx
    .update(s.runs)
    .set({ reply: reply || null })
    .where(eq(s.runs.id, runId));
}

/** `owner`/`repo` the runner read from the run's Git origin at start, or null. */
async function runRepo(tx: Pick<Tx, 'execute'>, runId: string) {
  const rows = await tx.execute<{ repo: string }>(dsql`
    SELECT data->>'repo' AS repo FROM events
    WHERE run_id = ${runId} AND type = 'status' AND data->>'repo' IS NOT NULL
    ORDER BY at, sequence LIMIT 1`);
  const found = rows[0]?.repo.match(/^([\w.-]+)\/([\w.-]+)$/);
  return found ? { owner: found[1]!, repo: found[2]! } : null;
}

/**
 * #69, #74: the latest pull/merge request link (GitHub, GitLab or Bitbucket) of any repository in
 * the run's messages and tools. `gitlab` lists the self-managed GitLab bases a link may use (#75);
 * a `/-/merge_requests/` link on any other server is skipped.
 */
export async function anyPullRequestUrl(
  tx: Pick<Tx, 'execute'>,
  runId: string,
  gitlab: readonly string[] = [],
) {
  const pattern = CHANGE_REQUEST_URL_PATTERN;
  // shortcut: the 20 newest matching events; a run that printed more unknown links than that is not expected.
  const rows = await tx.execute<{ text: string }>(dsql`
    SELECT data::text AS text FROM events
    WHERE run_id = ${runId} AND type IN ('message', 'tool') AND data::text ~* ${pattern}
    ORDER BY at DESC, sequence DESC LIMIT 20`);
  for (const row of rows) {
    const links = [...row.text.matchAll(new RegExp(pattern, 'gi'))].map((m) => m[0]).reverse();
    const found = links.find((link) => parseChangeRequestUrl(link, gitlab));
    if (found) return found;
  }
  return null;
}

/** The last GitHub pull request URL of the given repository that the run printed. */
export async function pullRequestUrl(
  tx: Pick<Tx, 'execute'>,
  runId: string,
  owner: string,
  repo: string,
) {
  const escape = (x: string) => x.replace(/[.\\]/g, '\\$&');
  const pattern = `https://github\\.com/${escape(owner)}/${escape(repo)}/pull/[0-9]+`;
  const rows = await tx.execute<{ text: string }>(dsql`
    SELECT data::text AS text FROM events
    WHERE run_id = ${runId} AND type IN ('message', 'tool') AND data::text ~* ${pattern}
    ORDER BY at DESC, sequence DESC LIMIT 1`);
  if (!rows[0]) return null;
  return [...rows[0].text.matchAll(new RegExp(pattern, 'gi'))].at(-1)?.[0] ?? null;
}

/**
 * Queues one result comment for a run on a tracker task that ended `completed` or `failed`.
 * Interrupted runs can continue under the same id, so they post nothing. The key makes a
 * replayed terminal event a no-op.
 */
export async function enqueueRunResult(tx: Tx, runId: string, status: string) {
  if (status !== 'completed' && status !== 'failed') return;
  const [row] = await tx
    .select({
      taskId: s.runs.taskId,
      error: s.runs.error,
      agent: s.agents.name,
      kind: s.taskSources.kind,
      config: s.taskSources.config,
    })
    .from(s.runs)
    .innerJoin(s.tasks, eq(s.tasks.id, s.runs.taskId))
    .innerJoin(s.taskSources, eq(s.taskSources.id, s.tasks.sourceId))
    .leftJoin(s.agents, eq(s.agents.id, s.runs.agentId))
    .where(eq(s.runs.id, runId));
  if (!row?.taskId || row.kind === 'local') return;
  const answer = await finalAnswer(tx, runId);
  const github = row.kind === 'github' ? githubSourceConfigSchema.safeParse(row.config) : null;
  // A GitHub source names its repository; the other trackers rely on the run's Git origin.
  const repository = github?.success ? github.data : await runRepo(tx, runId);
  const pr = repository ? await pullRequestUrl(tx, runId, repository.owner, repository.repo) : null;
  const body = [
    `**Crewfloor run ${status}**${row.agent ? ` by ${row.agent}` : ''}`,
    // Ahead of the answer, so the length bound cannot cut it off.
    pr ? `Pull request: ${pr}` : '',
    answer,
    status === 'failed' && row.error ? `Error: ${row.error.slice(0, 1000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  await enqueueOutbox(
    tx,
    row.taskId,
    'comment',
    { body: redact(body).slice(0, BODY_MAX) },
    `run:${runId}:result`,
  );
  // These trackers have a link of their own; on the others the comment line above is the link.
  if (pr && (row.kind === 'linear' || row.kind === 'jira'))
    await enqueueOutbox(
      tx,
      row.taskId,
      'link',
      { url: pr, title: `Pull request #${pr.split('/').at(-1)}` },
      `run:${runId}:link`,
    );
}
