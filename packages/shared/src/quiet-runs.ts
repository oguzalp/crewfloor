import { z } from 'zod';

/** `settings.quietRuns` (#189): minutes without a sign of life before Crewfloor warns; null = off. */
export const quietRunsSchema = z.object({
  minutes: z.number().int().min(5).max(240).nullable().default(20),
});
export type QuietRuns = z.infer<typeof quietRunsSchema>;

/** A damaged value warns as at first: it must not hold up the notifications or the work. */
export const quietRuns = (value: unknown): QuietRuns =>
  quietRunsSchema.safeParse(value ?? {}).data ?? { minutes: 20 };

/** How long something has been quiet: `25 min`, `2 h 5 min`. */
export function quietFor(since: Date | string, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}
