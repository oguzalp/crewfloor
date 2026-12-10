import { z } from 'zod';

/** One task of a CEO plan (#51): exactly one target, an agent or role or a workflow. */
export const planTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    brief: z.string().max(30000).default(''),
    // Defaults to the project of the message.
    projectId: z.guid().optional(),
    // An agent id, else a role name.
    agentOrRole: z.string().trim().min(1).max(100).optional(),
    workflowId: z.guid().optional(),
  })
  .strict()
  .refine((t) => !!t.agentOrRole !== !!t.workflowId, 'Choose an agent or role, or a workflow');
export type PlanTask = z.infer<typeof planTaskSchema>;

/** Body of the platform tool `propose_plan`. */
export const proposePlanSchema = z
  .object({
    summary: z.string().trim().max(2000).default(''),
    tasks: z.array(planTaskSchema).min(1).max(20),
  })
  .strict();

export const ceoMessageSchema = z
  .object({ message: z.string().trim().min(1).max(4000), projectId: z.guid().optional() })
  .strict();
export const confirmPlanSchema = z
  .object({ tasks: z.array(planTaskSchema).min(1).max(20).optional() })
  .strict();

export type PlanFacts = {
  title: string;
  // The task's project, its settings, and what the API found out about its target.
  project: { name: string; autoConfirm: boolean; limit: number };
  targetFound: boolean;
  held: boolean;
};

/**
 * Whether a plan is created without the confirm card (#51 addendum): every project allows it, the
 * plan fits the smallest limit, every target exists and is enabled, nothing is paused.
 * `reason` is the first rule that failed, written for the confirm card.
 */
export function planDecision(tasks: PlanFacts[]): { auto: true } | { auto: false; reason: string } {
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
