import { randomUUID } from 'node:crypto';
import { redact, type ChangesSentTo } from '@crewfloor/shared';
import { continueRun } from './continue-run.js';
import { sql } from './db.js';
import type { Starter } from './own-sign-in.js';
import { postComment } from './task-comments.js';
import { runToContinue } from './run-to-continue.js';

type Target = { taskId: string | null; runId: string; name: string; version: number };
type Sent = { sentTo: ChangesSentTo; runId?: string; reason?: string };

const changesPrompt = (d: Target, note: string) =>
  `The user asked for changes to your deliverable "${d.name}" (version ${d.version}):\n\n${note}\n\n` +
  `Make the changes, then add the file again with the add_deliverable tool under the same name.`;

/**
 * #159: takes a "Request changes" note to the agent by continuing the session that made the file.
 * When that session cannot take it now, the note becomes a comment on the task and `reason` says
 * why; a run without a task keeps it on the file only.
 */
export async function sendChanges(d: Target, note: string, startedBy: Starter): Promise<Sent> {
  let reason: string;
  try {
    const to = await sql.begin((tx) => runToContinue(tx, d, ['deliverables']));
    if ('runId' in to) {
      const next = await continueRun(to.runId, changesPrompt(d, note), randomUUID(), startedBy);
      return { sentTo: 'run', runId: next.id };
    }
    reason = to.reason;
  } catch (e) {
    reason = redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
  if (!d.taskId) return { sentTo: 'none', reason };
  await postComment(d.taskId, {
    id: randomUUID(),
    body: `Changes requested on **${d.name}** (version ${d.version}):\n\n${note}`,
  });
  return { sentTo: 'comment', reason };
}
