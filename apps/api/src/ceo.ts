import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ceoMessageSchema, matchMention, runtimeDefaults } from '@crewfloor/shared';
import { sql } from './db.js';
import { createAgent } from './agents.js';
import { confirmPlan, dismissPlan, listPlans, storePlan, undoPlan } from './ceo-plans.js';
import { enqueueRun } from './service.js';

const CEO_INSTRUCTIONS = `You are the CEO of a small AI office. The user gives you a goal in plain language.
Split it into concrete tasks and assign each to the right agent (by id), role or workflow listed in the context.
Call the tool propose_plan exactly once with every task; give each a short title and a brief the assignee can act on alone.
You never do the work yourself and never create tasks any other way. After propose_plan, answer in one sentence.`;

/** The CEO agent: the first active agent with role `ceo`, created on first use and editable like any agent. */
export async function ensureCeo() {
  const [existing] =
    await sql`SELECT id FROM agents WHERE role='ceo' AND archived_at IS NULL LIMIT 1`;
  if (existing) return existing.id as string;
  const [connection] =
    await sql`SELECT id FROM connections WHERE kind='openrouter_key' ORDER BY created_at LIMIT 1`;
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
 * What the CEO may see: names, roles, runtimes, ids, workflow names and open task titles. Never
 * run transcripts, connections, credentials or instructions.
 */
export async function ceoContext() {
  const [departments, agents, workflows, tasks, projects] = await Promise.all([
    sql`SELECT name FROM departments ORDER BY name`,
    sql`SELECT id, name, role, runtime FROM agents WHERE archived_at IS NULL AND role <> 'ceo' ORDER BY name`,
    sql`SELECT id, name FROM workflows WHERE enabled ORDER BY name`,
    sql`SELECT title FROM tasks WHERE status <> 'done' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 30`,
    sql`SELECT id, name FROM projects ORDER BY name`,
  ]);
  const list = (rows: readonly unknown[], line: (r: any) => string) =>
    rows.length ? rows.map((r) => `- ${line(r)}`).join('\n') : '- none';
  return [
    'Departments:\n' + list(departments, (d) => d.name),
    'Agents:\n' + list(agents, (a) => `${a.name} (role ${a.role}, ${a.runtime}) id ${a.id}`),
    'Workflows:\n' + list(workflows, (w) => `${w.name} id ${w.id}`),
    'Projects:\n' + list(projects, (p) => `${p.name} id ${p.id}`),
    'Open tasks (titles only):\n' + list(tasks, (t) => t.title),
  ].join('\n\n');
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
        { title: mention.rest.slice(0, 200), brief: mention.rest, agentOrRole: mention.agent.id },
      ],
    });
    return { plan };
  }
  const agentId = await ensureCeo();
  const prompt = `${await ceoContext()}\n\nUser message:\n${message}`;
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
ceoRoutes.post('/ceo/plans/:id/confirm', async (req, res) => {
  res.json(await confirmPlan(id(req.params.id), req.body));
});
ceoRoutes.post('/ceo/plans/:id/dismiss', async (req, res) => {
  res.json(await dismissPlan(id(req.params.id)));
});
ceoRoutes.post('/ceo/plans/:id/undo', async (req, res) => {
  res.json(await undoPlan(id(req.params.id)));
});
