import { boundEventData, type AgentEvent } from '@crewfloor/shared';
import type { ExternalToolArgs } from '@crewfloor/shared/external-mcp';
import { db, sql } from '../../db.js';
import { NotFoundError } from '../../agents.js';
import { finalAnswer, handoffFor } from '../../run-result.js';
import { runUsageSummary } from '../../usage.js';
import { runTests } from '../../platform.js';

const ANSWER_MAX = 3000;

/** Newest first; `cursor` is the last task id of the previous page. */
export async function listTasks(a: ExternalToolArgs<'list_tasks'>) {
  const like = a.query && `%${a.query.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await sql`
    SELECT t.id, t.title, t.status, ts.kind AS source, t.source_id, t.external_url AS url,
      t.goal_id, t.parent_id AS parent_task_id, t.labels, t.created_at
    FROM tasks t JOIN task_sources ts ON ts.id = t.source_id
    WHERE t.archived_at IS NULL
      ${a.status ? sql`AND t.status = ${a.status}` : sql``}
      ${like ? sql`AND (t.title ILIKE ${like} OR t.description ILIKE ${like})` : sql``}
      ${a.goal_id ? sql`AND t.goal_id = ${a.goal_id}` : sql``}
      ${a.source_id ? sql`AND t.source_id = ${a.source_id}` : sql``}
      ${a.parent_task_id ? sql`AND t.parent_id = ${a.parent_task_id}` : sql``}
      ${a.cursor ? sql`AND (t.created_at, t.id) < (SELECT created_at, id FROM tasks WHERE id = ${a.cursor})` : sql``}
    ORDER BY t.created_at DESC, t.id DESC LIMIT ${a.limit + 1}`;
  const page = rows.slice(0, a.limit);
  return { tasks: page, next_cursor: rows.length > a.limit ? page.at(-1)!.id : null };
}

export async function getTask({ task_id }: ExternalToolArgs<'get_task'>) {
  const [task] = await sql`
    SELECT t.id, t.title, t.description, t.status, ts.kind AS source, t.external_url AS url,
      t.goal_id, t.parent_id AS parent_task_id, t.labels, t.milestone, t.created_at
    FROM tasks t JOIN task_sources ts ON ts.id = t.source_id WHERE t.id = ${task_id}`;
  if (!task) throw new NotFoundError('Task not found');
  const [dependencies, subTasks, runs, [workflow], comments] = await Promise.all([
    sql`SELECT d.depends_on_task_id AS task_id, d.depends_on_ref AS ref, t.title, t.status
      FROM task_dependencies d LEFT JOIN tasks t ON t.id = d.depends_on_task_id
      WHERE d.task_id = ${task_id} ORDER BY d.depends_on_ref`,
    sql`SELECT id, title, status FROM tasks WHERE parent_id = ${task_id} ORDER BY created_at`,
    sql`SELECT r.id, r.status, a.name AS agent, r.created_at FROM runs r
      LEFT JOIN agents a ON a.id = r.agent_id WHERE r.task_id = ${task_id}
      ORDER BY r.created_at DESC LIMIT 5`,
    sql`SELECT i.id, i.workflow_id, w.name AS workflow, st.name AS step, i.status,
        i.reason AS wait_reason
      FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
        LEFT JOIN workflow_steps st ON st.id = i.current_step_id
      WHERE i.task_id = ${task_id} ORDER BY i.updated_at DESC LIMIT 1`,
    // Comments are platform messages on the task's runs, or (later) external ones naming the task.
    sql`SELECT e.data->>'text' AS text, coalesce(e.data->>'author', a.name) AS author, e.at
      FROM events e LEFT JOIN runs r ON r.id = e.run_id LEFT JOIN agents a ON a.id = r.agent_id
      WHERE e.type = 'message' AND e.data->>'kind' = 'comment'
        AND (r.task_id = ${task_id} OR e.data->>'taskId' = ${task_id})
      ORDER BY e.cursor DESC LIMIT 20`,
  ]);
  const [lastHandoff] = workflow
    ? await sql`SELECT from_run_id FROM handoffs
        WHERE instance_id = ${workflow.id} AND from_run_id IS NOT NULL
        ORDER BY created_at DESC LIMIT 1`
    : [];
  // #139: on a parallel step, each branch's current run.
  const branches = workflow
    ? await sql`SELECT b.branch, b.run_id, r.status, r.outcome FROM workflow_branch_runs b
        JOIN workflow_instances i ON i.id = b.instance_id AND b.step_id = i.current_step_id
          AND b.depth = i.depth
        JOIN runs r ON r.id = b.run_id WHERE b.instance_id = ${workflow.id} ORDER BY b.position`
    : [];
  return {
    ...task,
    dependencies,
    sub_tasks: subTasks,
    runs,
    workflow: workflow ? { ...workflow, ...(branches.length ? { branches } : {}) } : null,
    last_handoff: lastHandoff ? await handoffFor(db, lastHandoff.from_run_id) : null,
    comments: comments.reverse(),
  };
}

export async function getRun({ run_id }: ExternalToolArgs<'get_run'>) {
  const [run] = await sql`
    SELECT r.id, r.status, r.agent_id, a.name AS agent, r.task_id, r.worktree, r.reply, r.error,
      r.created_at, r.updated_at
    FROM runs r LEFT JOIN agents a ON a.id = r.agent_id WHERE r.id = ${run_id}`;
  if (!run) throw new NotFoundError('Run not found');
  const [[approval], events, usage, tests] = await Promise.all([
    sql`SELECT id, coalesce(request->>'title', request->>'toolName', 'Request') AS question
      FROM approvals WHERE run_id = ${run_id} AND decision IS NULL ORDER BY created_at LIMIT 1`,
    sql<{ type: AgentEvent['type']; data: Record<string, unknown>; at: Date }[]>`
      SELECT type, data, at FROM events WHERE run_id = ${run_id} ORDER BY cursor DESC LIMIT 50`,
    runUsageSummary(run_id),
    runTests(run_id),
  ]);
  const { reply, ...rest } = run;
  const answer = reply || (await finalAnswer(db, run_id, ANSWER_MAX));
  return {
    ...rest,
    pending_approval: approval ?? null,
    final_answer: answer.length > ANSWER_MAX ? '…' + answer.slice(-ANSWER_MAX) : answer,
    // Only reported usage counts; no report is `unknown`, never 0.
    usage: { status: usage.status, cost_usd: usage.costUsd ?? 'unknown' },
    events: events.reverse().map((e) => ({ ...e, data: boundEventData(e.type, e.data) })),
    // #10: what the agent reported with `report_tests`, one entry per suite.
    tests: tests.map((t) => ({
      suite: t.suite,
      passed: t.passed,
      failed: t.failed,
      skipped: t.skipped,
      coverage: t.coverage,
      failures: t.failures.slice(0, 10),
    })),
  };
}
