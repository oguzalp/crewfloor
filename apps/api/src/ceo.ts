import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ceoMessageSchema, matchMention, runtimeDefaults } from '@crewfloor/shared';
import { sql } from './db.js';
import type { Starter } from './own-sign-in.js';
import { createAgent } from './agents.js';
import { ceoContext } from './ceo-context.js';
import { previewGoalPlan } from './ceo-goals.js';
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

async function defaultProject(projectId?: string) {
  if (projectId) return projectId;
  const projects = await sql`SELECT id FROM projects LIMIT 2`;
  if (projects.length !== 1) throw new Error('Choose a project for this message');
  return projects[0].id as string;
}

/** `@Name do X` creates one task for that agent; any other message starts a CEO run that proposes a plan. */
export async function sendMessage(raw: unknown, startedBy: Starter = null) {
  const { message, projectId: chosen } = ceoMessageSchema.parse(raw);
  const projectId = await defaultProject(chosen);
  const agents = await sql<
    { id: string; name: string }[]
  >`SELECT id, name FROM agents WHERE archived_at IS NULL`;
  const mention = matchMention(message, agents);
  if (mention) {
    const plan = await storePlan({
      startedBy,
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
  const prompt = `${await ceoContext(message, projectId)}\n\nUser message:\n${message}`;
  const run = await enqueueRun(
    { projectId, agentId, prompt },
    randomUUID(),
    {
      ceoMessage: message,
    },
    startedBy,
  );
  return { runId: run.id };
}

export const ceoRoutes = Router();
const id = (v: unknown) => z.guid().parse(v);
ceoRoutes.post('/ceo/messages', async (req, res) => {
  res.status(202).json(await sendMessage(req.body, req.user?.id));
});
ceoRoutes.get('/ceo/plans', async (_req, res) => {
  res.json(await listPlans());
});
ceoRoutes.get('/ceo/plans/:id/goal-preview', async (req, res) => {
  res.json(await previewGoalPlan(id(req.params.id), id(req.query.workflowId)));
});
ceoRoutes.post('/ceo/plans/:id/confirm', async (req, res) => {
  res.json(await confirmPlan(id(req.params.id), req.body, req.user?.id));
});
ceoRoutes.post('/ceo/plans/:id/dismiss', async (req, res) => {
  res.json(await dismissPlan(id(req.params.id)));
});
ceoRoutes.post('/ceo/plans/:id/undo', async (req, res) => {
  res.json(await undoPlan(id(req.params.id)));
});
