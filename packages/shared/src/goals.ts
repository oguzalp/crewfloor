import { z } from 'zod';

export const goalStatusSchema = z.enum(['active', 'done', 'dropped']);
export type GoalStatus = z.infer<typeof goalStatusSchema>;

export const goalSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(''),
  targetDate: z.string().date().nullable().default(null),
  status: goalStatusSchema.default('active'),
  // #154: the one project its tasks run in; may be left out while there is only one project.
  projectId: z.guid().optional(),
});
export type GoalInput = z.infer<typeof goalSchema>;

export const goalUpdateSchema = z
  .object({
    title: goalSchema.shape.title,
    description: goalSchema.shape.description.removeDefault(),
    targetDate: goalSchema.shape.targetDate.removeDefault(),
    status: goalStatusSchema,
    projectId: z.guid(),
  })
  .partial();

/** The one line a run for a goal's task gets in front of its prompt. */
export function goalContextLine(goal: { title: string; description: string }) {
  const description = goal.description.replace(/\s+/g, ' ').trim();
  return `Goal: ${goal.title}${description ? ` (${description})` : ''}`;
}
