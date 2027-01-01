import { z } from 'zod';
import { hostSafeText } from './review-comment';
import { credentialCarrierSchema } from './sealed';

const TITLE_MAX = 200;
// Bitbucket takes 32,768 characters, the other hosts more.
const BODY_MAX = 20_000;

/**
 * #279: push the worktree's branch and open its pull or merge request. The runner reads the
 * repository from `origin`; the connection is used only when it is for that server.
 */
export const openPullCommandSchema = z.object({
  runId: z.guid(),
  worktree: z.string().min(1),
  connection: credentialCarrierSchema.nullable(),
  title: z.string().min(1).max(TITLE_MAX),
  body: z.string().max(BODY_MAX),
});
export type OpenPullCommand = z.infer<typeof openPullCommandSchema>;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** The title and text of a pull request for a task; the agent's words are made safe for a host. */
export function pullRequestText(task: { title: string; url: string | null }, summary: string) {
  const foot = [task.url && `Task: ${task.url}`, '_Opened by Crewfloor_']
    .filter(Boolean)
    .join('\n\n');
  const room = BODY_MAX - foot.length - 2;
  return {
    title: cut(task.title.replace(/\s+/g, ' ').trim(), TITLE_MAX) || 'Changes',
    body: [cut(hostSafeText(summary.trim()), room), foot].filter(Boolean).join('\n\n'),
  };
}
