import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { agentTemplates, answerQuestionsSchema, redact, type CeoQuestion } from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ensureCeo } from './ceo.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { enqueueRun } from './service.js';

type Start = {
  projectId: string;
  goalId: string;
  message: string;
  answers: CeoQuestion[];
  startedBy: Starter;
};

const answerLines = (answers: CeoQuestion[]) =>
  answers.map((q) => `- ${q.question}\n  Answer: ${q.answer || 'no preference, you decide'}`);

/**
 * How to start a project (#158). Here and not in the CEO's stored instructions: those are the
 * user's to edit once the CEO exists. Names and roles only, as in `ceoContext()`.
 */
async function startPrompt({ projectId, message, answers }: Start) {
  const [project] = await sql`SELECT name FROM projects WHERE id=${projectId}`;
  const agents = await sql`SELECT id, name, role, runtime FROM agents
    WHERE archived_at IS NULL AND role <> 'ceo'
      AND (cardinality(project_ids) = 0 OR ${projectId}::uuid = ANY(project_ids)) ORDER BY name`;
  return [
    `The project "${project.name}" is new. Its folder holds only AGENTS.md and CLAUDE.md. Plan its first tasks: call propose_plan exactly once.`,
    answers.length
      ? 'The user has answered your questions, below. Propose tasks now; you cannot ask again.'
      : 'If you cannot plan well without knowing more, send 1 to 4 short questions, with options where they help, and no tasks. You can ask only this once. Otherwise propose tasks.',
    [
      'Rules for the tasks:',
      '- 1 to 6 tasks, each with a title and a brief its agent can act on alone. Results are files in the project folder.',
      '- They start in the order you list them, one at a time. Do not use after, workflows, goal_id or task_id.',
      '- Give each task to an existing agent (by id). When none fits, add a hire from the templates and name that hire in agent_or_role. The user confirms hires and tasks together.',
      '- The project can be any kind of work: research, writing, marketing, software. Plan software tasks only when the goal needs software.',
      '- For software, the first task is setup: choose the stack, create it with its official generator, run git init and make a first commit, and write the real build and test commands in AGENTS.md.',
    ].join('\n'),
    'Agents:\n' +
      (agents.map((a) => `- ${a.name} (role ${a.role}, ${a.runtime}) id ${a.id}`).join('\n') ||
        '- none'),
    'Templates to hire from:\n' +
      Object.entries(agentTemplates)
        .map(([key, t]) => `- ${key}: ${t.fields.role}, ${t.department}`)
        .join('\n'),
    ...(answers.length ? ['Answers:\n' + answerLines(answers).join('\n')] : []),
    `What the user wants to achieve:\n${message}`,
  ].join('\n\n');
}

/** Queues the CEO run; its plan is linked to the goal through `runs.input`. */
async function queueStart(start: Start, runId: string) {
  const agentId = await ensureCeo();
  const run = await enqueueRun(
    { projectId: start.projectId, agentId, prompt: await startPrompt(start) },
    runId,
    { ceoMessage: start.message, ceoGoalId: start.goalId, ceoAnswers: start.answers },
    start.startedBy,
  );
  return run.id;
}

const why = (e: unknown) => redact(e instanceof Error ? e.message : String(e)).slice(0, 1000);

/**
 * The folder of a new project is there: the CEO plans its goal. A CEO that cannot start leaves a
 * card with the reason instead of an error, because nobody waits for this call.
 */
export async function startProjectCeo(projectId: string) {
  const [goal] = await sql`SELECT g.id, g.title, g.description, p.created_by AS "startedBy"
    FROM goals g JOIN projects p ON p.id = g.project_id
    WHERE g.project_id=${projectId} AND g.status='active' ORDER BY g.created_at LIMIT 1`;
  if (!goal) return;
  const message = goal.description || goal.title;
  try {
    // The goal's id as the run's: a repeated start queues nothing twice.
    const { startedBy } = goal;
    await queueStart({ projectId, goalId: goal.id, message, answers: [], startedBy }, goal.id);
  } catch (e) {
    await sql`INSERT INTO ceo_plans(source,project_id,message,tasks,status,reason,goal_id)
      VALUES('ceo',${projectId},${message},'[]','blocked',${why(e)},${goal.id})`;
  }
}

const planRow = async (id: string) => (await sql`SELECT * FROM ceo_plans WHERE id=${id}`)[0];

/** The answers start one more CEO run, once; if it cannot start, the questions stay open. */
export async function answerQuestions(id: string, raw: unknown, startedBy: Starter = null) {
  const { answers } = answerQuestionsSchema.parse(raw);
  await sql.begin(async (tx) => {
    const [plan] = await tx`SELECT * FROM ceo_plans WHERE id=${id} FOR UPDATE`;
    if (!plan) throw new NotFoundError('Plan not found');
    if (plan.status === 'answered') return;
    const questions = plan.questions as CeoQuestion[];
    if (plan.status !== 'proposed' || !questions.length)
      throw new ConflictError('This card has no open questions');
    if (!plan.goal_id) throw new ConflictError('The goal of these questions was deleted');
    if (answers.length !== questions.length) throw new Error('Answer every question');
    const answered = questions.map((q, i) => ({ ...q, answer: answers[i] }));
    await queueStart(
      {
        projectId: plan.project_id,
        goalId: plan.goal_id,
        message: plan.message,
        answers: answered,
        startedBy,
      },
      randomUUID(),
    );
    await tx`UPDATE ceo_plans SET status='answered', questions=${tx.json(answered)},
      resolved_at=now() WHERE id=${id}`;
  });
  return planRow(id);
}

/** Try again on a blocked card: a new CEO run takes its place, or the card shows the new reason. */
export async function retryStart(id: string, startedBy: Starter = null) {
  await sql.begin(async (tx) => {
    const [plan] = await tx`SELECT * FROM ceo_plans WHERE id=${id} FOR UPDATE`;
    if (!plan) throw new NotFoundError('Plan not found');
    if (plan.status !== 'blocked') throw new ConflictError(`The plan is already ${plan.status}`);
    if (!plan.goal_id) throw new ConflictError('The goal of this card was deleted');
    try {
      await queueStart(
        {
          projectId: plan.project_id,
          goalId: plan.goal_id,
          message: plan.message,
          answers: plan.questions as CeoQuestion[],
          startedBy,
        },
        randomUUID(),
      );
      await tx`DELETE FROM ceo_plans WHERE id=${id}`;
    } catch (e) {
      await tx`UPDATE ceo_plans SET reason=${why(e)} WHERE id=${id}`;
    }
  });
  return (await planRow(id)) ?? { id, status: 'restarted' };
}

export const ceoStartRoutes = Router();
const uuid = (v: unknown) => z.guid().parse(v);
ceoStartRoutes.post('/ceo/plans/:id/answer', async (req, res) => {
  res.json(await answerQuestions(uuid(req.params.id), req.body, req.user?.id));
});
ceoStartRoutes.post('/ceo/plans/:id/retry', async (req, res) => {
  res.json(await retryStart(uuid(req.params.id), req.user?.id));
});
