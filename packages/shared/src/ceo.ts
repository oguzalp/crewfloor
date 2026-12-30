import { z } from 'zod';
import { agentTemplates, proposeName } from './agent-templates';
import { agentNameMaxLength } from './agents';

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

/** #158: what the CEO asks before it plans a new project; an empty answer leaves it to the CEO. */
export const ceoQuestionSchema = z
  .object({
    question: z.string().trim().min(1).max(500),
    options: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
    answer: z.string().max(2000).optional(),
  })
  .strict();
export type CeoQuestion = z.infer<typeof ceoQuestionSchema>;
export const answerQuestionsSchema = z
  .object({ answers: z.array(z.string().trim().max(2000)).min(1).max(4) })
  .strict();

/** #158: an agent the plan hires from a built-in template when it is confirmed. */
export const proposedHireSchema = z
  .object({
    template: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(agentNameMaxLength).optional(),
  })
  .strict();
/** The stored hire; the plan's tasks name it by `key`, so the card can rename it. */
export type PlanHire = { key: string; template: string; name: string; agentId?: string };

/**
 * Gives every hire a key and a free name, and points the tasks that name a hire (by its name,
 * template, label or role) to that key. An agent id is never a hire.
 */
export function planHires(
  proposed: z.infer<typeof proposedHireSchema>[],
  tasks: PlanTask[],
  taken: string[],
): { hires: PlanHire[]; tasks: PlanTask[] } {
  const names = [...taken];
  const hires = proposed.map((h, i) => {
    const template = Object.hasOwn(agentTemplates, h.template)
      ? agentTemplates[h.template]
      : undefined;
    if (!template)
      throw new Error(
        `Unknown template "${h.template}"; use one of ${Object.keys(agentTemplates).join(', ')}`,
      );
    const name = proposeName(h.name ?? template.label, names);
    names.push(name);
    return { key: `hire-${i + 1}`, template: h.template, name };
  });
  const same = (a: string | undefined, b: string) => a?.trim().toLowerCase() === b.toLowerCase();
  const hireFor = (target: string | undefined) =>
    hires.find((h, i) => same(target, h.name) || same(target, proposed[i].name ?? h.name)) ??
    hires.find((h) => {
      const t = agentTemplates[h.template];
      return [h.template, t.label, t.fields.role].some((x) => same(target, x));
    });
  return {
    hires,
    tasks: tasks.map((t) => {
      const hire = hireFor(t.agentOrRole);
      return hire ? { ...t, agentOrRole: hire.key } : t;
    }),
  };
}

/**
 * Body of the platform tool `propose_plan`: a task list with the agents to hire for it (#158), a
 * goal to run (#156), or questions to answer first (#158).
 */
export const proposePlanSchema = z
  .object({
    summary: z.string().trim().max(2000).default(''),
    tasks: planTasksSchema.optional(),
    goal: planGoalSchema.optional(),
    hires: z.array(proposedHireSchema).max(5).default([]),
    questions: z
      .array(ceoQuestionSchema.omit({ answer: true }))
      .min(1)
      .max(4)
      .optional(),
  })
  .strict()
  .refine(
    (p) => [p.tasks, p.goal, p.questions].filter(Boolean).length === 1,
    'Propose tasks, a goal or questions, only one of them',
  )
  .refine((p) => !p.hires.length || !!p.tasks, 'Hire agents only together with tasks');

export const ceoMessageSchema = z
  .object({ message: z.string().trim().min(1).max(4000), projectId: z.guid().optional() })
  .strict();
export const confirmPlanSchema = z
  .object({
    tasks: planTasksSchema.optional(),
    // #156: what the card changed on a goal plan; the goal itself is fixed.
    goal: planGoalSchema.omit({ goalId: true }).optional(),
    // #158: the hires that stay, renamed or not.
    hires: z
      .array(
        z.object({
          key: z.string().max(20),
          name: z.string().trim().min(1).max(agentNameMaxLength),
        }),
      )
      .max(5)
      .optional(),
  })
  .strict();

/** The reason of a plan that a newer one in the same chat replaced; its card then says Replaced. */
export const PLAN_REPLACED = 'replaced by a newer plan in this chat';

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
