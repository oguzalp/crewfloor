import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  ceoMessageSchema,
  matchMention,
  namedKeys,
  nextTask,
  rankTasks,
  runtimeDefaults,
  type CeoTask,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { createAgent } from './agents.js';
import { goalContext, previewGoalPlan } from './ceo-goals.js';
import { confirmPlan, dismissPlan, listPlans, storePlan, undoPlan } from './ceo-plans.js';
import { enqueueRun } from './service.js';

const CEO_INSTRUCTIONS = `You are the CEO of a small AI office. The user gives you a goal in plain language.
You start work; workflows and agents do it. Call the tool propose_plan exactly once.
- When the user names an existing task (by key or title) or asks for the next task, start that one
  existing task: one plan step with its task_id and the enabled workflow that covers it (the API
  sends such a step to that workflow anyway).
  For "the next task" use the task the context names as next. Never create a new task for it.
- Only for genuinely new work, split it into tasks for agents (by id), roles or workflows, each with
  a short title and a brief the assignee can act on alone. A step that must wait for an earlier
  step lists it in after and targets a workflow.
You never do the work yourself and never create tasks any other way. After propose_plan, answer in one sentence.`;

/** The CEO agent: the first active agent with role `ceo`, created on first use and editable like any agent. */
export async function ensureCeo() {
  const [existing] =
    await sql`SELECT id, runtime, connection_id FROM agents WHERE role='ceo' AND archived_at IS NULL LIMIT 1`;
  const [connection] =
    await sql`SELECT id FROM connections WHERE kind='openrouter_key' ORDER BY created_at LIMIT 1`;
  if (existing) {
    // Made before there was a connection (#158): without one an OpenRouter agent can never run.
    if (existing.runtime === 'openrouter' && !existing.connection_id && connection)
      await sql`UPDATE agents SET connection_id=${connection.id}, updated_at=now()
        WHERE id=${existing.id} AND connection_id IS NULL`;
    return existing.id as string;
  }
  const defaults = runtimeDefaults.openrouter;
  const agent = await createAgent({
    name: 'CEO',
    role: 'ceo',
    runtime: 'openrouter',
    model: defaults.model,
    connectionId: connection?.id ?? null,
    instructions: CEO_INSTRUCTIONS,
    permissions: defaults.permissions,
    avatarColor: 'teal',
  });
  return agent.id as string;
}

/**
 * What the CEO may see: names, roles, runtimes, ids, workflow names and triggers, active goals
 * with their progress (#156), and open tasks
 * with their key, status, labels and dependencies. Never run transcripts, connections,
 * credentials or instructions. Tasks whose key the message names come first (#136).
 */
export async function ceoContext(message = '') {
  const [departments, agents, workflows, projects, tasks, goals] = await Promise.all([
    sql`SELECT name FROM departments ORDER BY name`,
    sql`SELECT id, name, role, runtime FROM agents WHERE archived_at IS NULL AND role <> 'ceo' ORDER BY name`,
    sql`SELECT id, name, trigger->>'status' AS status FROM workflows WHERE enabled AND single_agent_id IS NULL ORDER BY name`,
    sql`SELECT id, name FROM projects ORDER BY name`,
    openTasks(),
    goalContext(),
  ]);
  const list = (rows: readonly unknown[], line: (r: any) => string) =>
    rows.length ? rows.map((r) => `- ${line(r)}`).join('\n') : '- none';
  const keys = namedKeys(
    message,
    tasks.flatMap((t) => (t.key ? [t.key] : [])),
  );
  const named = tasks.filter((t) => t.key && keys.includes(t.key));
  const next = nextTask(tasks);
  const sections = [
    'Departments:\n' + list(departments, (d) => d.name),
    'Agents:\n' + list(agents, (a) => `${a.name} (role ${a.role}, ${a.runtime}) id ${a.id}`),
    'Workflows:\n' +
      list(workflows, (w) => `${w.name} id ${w.id}${w.status ? ` (starts on ${w.status})` : ''}`),
    'Projects:\n' + list(projects, (p) => `${p.name} id ${p.id}`),
  ];
  if (goals) sections.push(goals);
  if (named.length) sections.push('Tasks named in the message:\n' + list(named, taskLine));
  sections.push('Next task by the rule: ' + (next ? taskLine(next) : 'none'));
  sections.push('Open tasks:\n' + list(rankTasks(tasks).slice(0, TASK_LIMIT), taskLine));
  return sections.join('\n\n');
}

const TASK_LIMIT = 30;

const taskLine = (t: CeoTask) =>
  [
    `${t.key ? `${t.key} ` : ''}"${t.title}" task_id ${t.id}`,
    `status ${t.status}${t.busy ? ' (being worked on)' : ''}`,
    t.labels.length ? `labels ${t.labels.join(', ')}` : '',
    t.milestone !== null ? `milestone ${t.milestone}` : '',
    t.waitsOn.length ? `waits on ${t.waitsOn.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** Open tasks (newest 500) with what the next-task rule needs. */
export async function openTasks(): Promise<CeoTask[]> {
  return sql<CeoTask[]>`
    SELECT t.id, t.title, t.external_key AS key, t.status, t.labels, t.milestone,
      t.created_at AS "createdAt",
      ARRAY(SELECT CASE WHEN o.id IS NULL THEN d.depends_on_ref ELSE o.title END
        FROM task_dependencies d LEFT JOIN tasks o ON o.id = d.depends_on_task_id
        WHERE d.task_id = t.id AND (o.id IS NULL OR o.status <> 'done') ORDER BY 1) AS "waitsOn",
      (SELECT count(*)::int FROM task_dependencies d JOIN tasks w ON w.id = d.task_id
        WHERE d.depends_on_task_id = t.id AND w.status <> 'done' AND w.archived_at IS NULL) AS blocks,
      (EXISTS (SELECT 1 FROM workflow_instances i WHERE i.task_id = t.id
          AND i.status IN ('running','waiting','escalated'))
        OR EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id
          AND r.status IN ('queued','dispatching','running','waiting_approval'))) AS busy
    FROM tasks t WHERE t.status <> 'done' AND t.archived_at IS NULL
    ORDER BY t.created_at DESC LIMIT 500`;
}

async function defaultProject(projectId?: string) {
  if (projectId) return projectId;
  const projects = await sql`SELECT id FROM projects LIMIT 2`;
  if (projects.length !== 1) throw new Error('Choose a project for this message');
  return projects[0].id as string;
}

/** `@Name do X` creates one task for that agent; any other message starts a CEO run that proposes a plan. */
export async function sendMessage(raw: unknown) {
  const { message, projectId: chosen } = ceoMessageSchema.parse(raw);
  const projectId = await defaultProject(chosen);
  const agents = await sql<
    { id: string; name: string }[]
  >`SELECT id, name FROM agents WHERE archived_at IS NULL`;
  const mention = matchMention(message, agents);
  if (mention) {
    const plan = await storePlan({
      runId: null,
      source: 'direct',
      projectId,
      message,
      summary: '',
      tasks: [
        {
          title: mention.rest.split('\n')[0].slice(0, 200).trim(),
          brief: mention.rest,
          agentOrRole: mention.agent.id,
        },
      ],
    });
    return { plan };
  }
  const agentId = await ensureCeo();
  const prompt = `${await ceoContext(message)}\n\nUser message:\n${message}`;
  const run = await enqueueRun({ projectId, agentId, prompt }, randomUUID(), {
    ceoMessage: message,
  });
  return { runId: run.id };
}

export const ceoRoutes = Router();
const id = (v: unknown) => z.guid().parse(v);
ceoRoutes.post('/ceo/messages', async (req, res) => {
  res.status(202).json(await sendMessage(req.body));
});
ceoRoutes.get('/ceo/plans', async (_req, res) => {
  res.json(await listPlans());
});
ceoRoutes.get('/ceo/plans/:id/goal-preview', async (req, res) => {
  res.json(await previewGoalPlan(id(req.params.id), id(req.query.workflowId)));
});
ceoRoutes.post('/ceo/plans/:id/confirm', async (req, res) => {
  res.json(await confirmPlan(id(req.params.id), req.body));
});
ceoRoutes.post('/ceo/plans/:id/dismiss', async (req, res) => {
  res.json(await dismissPlan(id(req.params.id)));
});
ceoRoutes.post('/ceo/plans/:id/undo', async (req, res) => {
  res.json(await undoPlan(id(req.params.id)));
});
