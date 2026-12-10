import { z } from 'zod';

/** `settings.concurrency`: how many runs may be active at once across all agents. */
export const concurrencySchema = z.object({
  maxRuns: z.number().int().min(1).max(16).default(2),
});
export type Concurrency = z.infer<typeof concurrencySchema>;
