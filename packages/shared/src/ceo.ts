import { z } from 'zod';

/**
 * One task of a CEO plan (#51): exactly one target, an agent or role or a workflow. With `taskId`
 * (#136) the step starts that existing task instead of creating one, and its title may be left out.
 */
export const planTaskSchema = z
  .object({
    title: z.string().trim().max(200).default(''),
    brief: z.string().max(30000).default(''),
    // Defaults to the project of the message.
    projectId: z.guid().optional(),
    // An agent id, else a role name.
    agentOrRole: z.string().trim().min(1).max(100).optional(),
    workflowId: z.guid().optional(),
    // #136: an existing task to start; `taskKey` is filled by the API for the confirm card.
    taskId: z.guid().optional(),
    taskKey: z.string().max(100).nullable().optional(),
    // #136: indexes of earlier steps of this plan that must finish first.
    after: z.array(z.number().int().min(0).max(19)).max(19).optional(),
  })
  .strict()
  .refine((t) => !!t.agentOrRole !== !!t.workflowId, 'Choose an agent or role, or a workflow')
  .refine((t) => !!t.taskId || t.title.length > 0, 'Give the new task a title')
  .refine((t) => !(t.taskId && t.after?.length), 'An existing task cannot wait on other steps');
export type PlanTask = z.infer<typeof planTaskSchema>;

/**
 * Plan-wide rules (#136): an existing task appears once, and a step waits only on earlier steps
 * and only when it targets a workflow, which already waits for dependencies; an agent run cannot.
 */
export const planTasksSchema = z
  .array(planTaskSchema)
  .min(1)
  .max(20)
  .superRefine((tasks, c) => {
    const seen = new Set<string>();
    tasks.forEach((t, i) => {
      if (t.taskId && seen.has(t.taskId))
        c.addIssue({ code: 'custom', path: [i, 'taskId'], message: 'A task can be started once' });
      if (t.taskId) seen.add(t.taskId);
      if (!t.after?.length) return;
      if (t.after.some((n) => n >= i))
        c.addIssue({ code: 'custom', path: [i, 'after'], message: 'Wait only on earlier steps' });
      if (!t.workflowId)
        c.addIssue({
          code: 'custom',
          path: [i, 'after'],
          message: 'Use a workflow for steps that wait on others',
        });
    });
  });

/** #156: a plan that runs a whole goal as a backlog batch instead of listing tasks. */
export const planGoalSchema = z
  .object({
    goalId: z.guid(),
    // Null = the CEO named none and the project has several; the confirm card asks.
    workflowId: z.guid().nullable().default(null),
    maxParallel: z.number().int().min(1).max(10).default(2),
  })
  .strict();
export type PlanGoal = z.infer<typeof planGoalSchema>;

/** Body of the platform tool `propose_plan`: a task list, or a goal to run (#156). */
export const proposePlanSchema = z
  .object({
    summary: z.string().trim().max(2000).default(''),
    tasks: planTasksSchema.optional(),
    goal: planGoalSchema.optional(),
  })
  .strict()
  .refine((p) => !!p.tasks !== !!p.goal, 'Propose tasks or a goal, not both');

export const ceoMessageSchema = z
  .object({ message: z.string().trim().min(1).max(4000), projectId: z.guid().optional() })
  .strict();
export const confirmPlanSchema = z
  .object({
    tasks: planTasksSchema.optional(),
    // #156: what the card changed on a goal plan; the goal itself is fixed.
    goal: planGoalSchema.omit({ goalId: true }).optional(),
  })
  .strict();

export type PlanFacts = {
  title: string;
  // The task's project, its settings, and what the API found out about its target.
  project: { name: string; autoConfirm: boolean; limit: number };
  targetFound: boolean;
  held: boolean;
  // #136: the step names an existing task that is gone, archived or done.
  taskMissing?: boolean;
};

/**
 * Whether a plan is created without the confirm card (#51 addendum): every project allows it, the
 * plan fits the smallest limit, every target exists and is enabled, nothing is paused.
 * `reason` is the first rule that failed, written for the confirm card.
 */
export function planDecision(tasks: PlanFacts[]): { auto: true } | { auto: false; reason: string } {
  const gone = tasks.find((t) => t.taskMissing);
  if (gone) return { auto: false, reason: `"${gone.title}" is not an open task any more` };
  const off = tasks.find((t) => !t.project.autoConfirm);
  if (off)
    return { auto: false, reason: `project "${off.project.name}" asks before creating plans` };
  const limit = Math.min(...tasks.map((t) => t.project.limit));
  if (tasks.length > limit)
    return { auto: false, reason: `plan has ${tasks.length} tasks, limit ${limit}` };
  const missing = tasks.find((t) => !t.targetFound);
  if (missing)
    return { auto: false, reason: `"${missing.title}" has no available agent or enabled workflow` };
  const held = tasks.find((t) => t.held);
  if (held) return { auto: false, reason: `"${held.title}" targets a paused agent or department` };
  return { auto: true };
}

/**
 * `@Name do X` → the agent and the rest of the text, matching the longest agent name first
 * (names may contain spaces), case-insensitively; null when the text starts with no known name.
 */
export function matchMention<T extends { name: string }>(text: string, agents: T[]) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('@')) return null;
  const body = trimmed.slice(1);
  const found = [...agents]
    .sort((a, b) => b.name.length - a.name.length)
    .find((a) => {
      const head = body.slice(0, a.name.length);
      return (
        head.toLowerCase() === a.name.toLowerCase() &&
        (body.length === a.name.length || /\s/.test(body[a.name.length]))
      );
    });
  const rest = found ? body.slice(found.name.length).trim() : '';
  return found && rest ? { agent: found, rest } : null;
}
