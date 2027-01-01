import { z } from 'zod';

/** #67: an admin names a runner and gets its `cf_run_` token once. */
export const runnerCreateSchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
/** #272: a rename, and whether the caller's own Claude Code and Codex sign-ins on it may pay for their runs. */
export const runnerUpdateSchema = z
  .object({ name: runnerCreateSchema.shape.name, signIn: z.enum(['mine', 'off']) })
  .partial()
  .strict();
export type RunnerCreate = z.input<typeof runnerCreateSchema>;

/** #269: what a machine that is being set up sends for its token. */
export const runnerSetupSchema = z.object({ code: z.string().trim().min(1).max(40) }).strict();
/** A setup code, shown once. */
export interface RunnerSetupCode {
  code: string;
  expiresAt: string;
}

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
  // #269: whether a setup command can be made for it, and whether one still waits to be used.
  canSetUp: z.boolean(),
  setupPending: z.boolean(),
  // #272: whose sign-ins it has, for the caller; null where sign-ins need no owner.
  signIn: z.enum(['off', 'mine', 'other']).nullable(),
  signInOwner: z.string().nullable(),
});
export type Runner = z.infer<typeof runnerSchema>;
/** The create response: the raw token, shown once. */
export interface CreatedRunner {
  runner: Runner;
  token: string;
}

/** The API's 403 detail for an event of another runner's run; the runner quarantines that event. */
export const foreignRunError = 'This run belongs to another runner';
