import { z } from 'zod';

/** #67: an admin names a runner and gets its `cf_run_` token once. */
export const runnerCreateSchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export type RunnerCreate = z.input<typeof runnerCreateSchema>;

/** A runner as the API lists it: never a token or its hash. */
export const runnerSchema = z.object({
  id: z.guid(),
  name: z.string(),
  prefix: z.string().nullable(),
  isDefault: z.boolean(),
  online: z.boolean(),
  lastSeenAt: z.string().nullable(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
  projectCount: z.number().int(),
  protocolVersion: z.number().nullable(),
  providers: z.record(z.string(), z.unknown()),
  // Its PROJECT_ROOTS as last reported (#158); empty until the first heartbeat.
  projectRoots: z.array(z.string()),
});
export type Runner = z.infer<typeof runnerSchema>;
/** The create response: the raw token, shown once. */
export interface CreatedRunner {
  runner: Runner;
  token: string;
}

/** The API's 403 detail for an event of another runner's run; the runner quarantines that event. */
export const foreignRunError = 'This run belongs to another runner';
