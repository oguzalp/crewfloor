import { z } from 'zod';
import type { Permissions } from './agents';

/** #188: a run that only plans. OpenRouter agents have no session to go on with afterwards. */
export const planFirstRuntimes = ['claude', 'codex', 'acp'];

/** The agent's permissions while it plans. A shell command can write files, so each one asks. */
export const planPermissions = (p: Permissions): Permissions => ({
  ...p,
  bash: p.bash === 'allow' ? 'ask' : p.bash,
  write: 'deny',
  push: 'deny',
  merge: 'deny',
  external: 'deny',
});

/** Follows the task in every run that only plans; the stored prompt stays the person's own. */
export const PLAN_FIRST_PROMPT =
  `Plan first: do not carry this out yet. Read what you need, change no files, and write a plan the ` +
  `user can check: what you will change and where, in which order, how you will test it, and what ` +
  `is unclear. Hand it over with the add_deliverable tool, using \`content\` and the name plan.md, ` +
  `then end your turn. The user approves it or asks for changes; you carry it out only after that.`;

/** The inbox item of a finished plan (`approvals.request`). */
export const planApprovalSchema = z.object({
  kind: z.literal('plan'),
  title: z.string(),
  deliverableId: z.guid(),
  name: z.string(),
  version: z.number().int(),
});
export type PlanApproval = z.infer<typeof planApprovalSchema>;
export const planTitle = (agent: string | null) => `${agent || 'An agent'} has a plan ready`;
