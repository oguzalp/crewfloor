/**
 * Steps of an unattended workflow (an autonomous loop, opt-in per workflow) run with nobody
 * watching, so an agent that asks a question and waits stalls the whole workflow. These texts
 * tell the agent to decide and go on.
 */

/** Appended to every agent step's prompt of an unattended workflow. */
export const UNATTENDED_NOTE =
  'You are running unattended as one step of an automated workflow: nobody can answer questions ' +
  'or confirm anything until the step ends. Do not ask and do not stop to wait. When something ' +
  'is unclear, choose the most reasonable option for this task and codebase, list each choice ' +
  'under "Assumptions" in your final answer, and finish the work. Only when the task truly cannot ' +
  'be done, say why in your final answer.';

/** What the agent hears back when it calls its question tool (AskUserQuestion) anyway. */
export const UNATTENDED_ANSWER =
  'Nobody can answer: this is an unattended workflow step. Do not ask again. Pick the option ' +
  'that best fits the task and the codebase, note it under "Assumptions" in your final answer, ' +
  'and continue.';

/** Shown on the run when an `ask` permission is refused in an unattended workflow. */
export const UNATTENDED_DENIAL =
  'Permission denied: this unattended workflow step cannot wait for approval. Allow the ' +
  "category in the agent's permissions if the step needs it.";

/** #109: refused actions an unattended step may have before it stops (per workflow, `maxDenials`). */
export const DEFAULT_MAX_DENIALS = 5;

/**
 * #109: the report of an unattended step stopped after too many refused actions; the workflow
 * escalates it like any `blocked` report, with the refused actions as its questions.
 */
export function deniedReport(denied: string[]) {
  return {
    status: 'blocked' as const,
    summary:
      `Stopped after ${denied.length} refused actions: this unattended step kept needing ` +
      "permissions it does not have. Allow what it needs in the agent's permissions, or run it " +
      'attended, then try again.',
    warnings: [],
    assumptions: [],
    questions: denied.slice(0, 20).map((x) => `Allow ${x}?`),
    artifacts: [],
  };
}

/** How often a step that ended without its report is asked to finish, in the same session. */
export const MAX_NUDGES = 2;

/** The follow-up prompt for such a step; `reportLine` says how to report the status it still owes. */
export const finishPrompt = (reportLine: string) =>
  'Your last reply ended this workflow step without its status, so the workflow could not move ' +
  'on. Nobody will answer questions here. If you asked something, answer it yourself with the ' +
  'most reasonable choice and note it under "Assumptions". Finish any remaining work, then ' +
  `reply with a short summary. ${reportLine}`;
