/**
 * Workflow step runs are unattended: nobody watches them while they run, so an agent that asks a
 * question and waits stalls the whole workflow. These texts tell the agent to decide and go on.
 */

/** Appended to every agent step's prompt. */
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

/** How often a step that ended without its verdict is asked to finish, in the same session. */
export const MAX_NUDGES = 2;

/** The follow-up prompt for such a step; `verdictLine` names the verdict it still owes. */
export const finishPrompt = (verdictLine: string) =>
  'Your last reply ended this workflow step without its verdict, so the workflow could not move ' +
  'on. Nobody will answer questions here. If you asked something, answer it yourself with the ' +
  'most reasonable choice and note it under "Assumptions". Finish any remaining work, then ' +
  `reply with a short summary. ${verdictLine}`;
