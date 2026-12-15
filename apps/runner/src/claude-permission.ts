import {
  agentQuestions,
  answeredInput,
  questionToolName,
  UNATTENDED_ANSWER,
  type AdapterContext,
} from '@crewfloor/shared';

export interface ToolRequest {
  toolName: string;
  input: Record<string, unknown>;
  toolUseId: string;
  decisionReason?: unknown;
}
export type ToolDecision =
  | { behavior: 'allow'; updatedInput: Record<string, unknown>; toolUseID: string }
  | { behavior: 'deny'; message: string; toolUseID: string };

/**
 * Claude's answer to one `can_use_tool` request, shared by the CLI and SDK runtimes. An
 * AskUserQuestion request goes back with the user's answers in `updatedInput.answers` (#42);
 * every other tool is a plain approve or reject.
 */
export async function toolDecision(
  context: AdapterContext,
  request: ToolRequest,
): Promise<ToolDecision> {
  const { input, toolUseId: toolUseID } = request;
  const question = agentQuestions(request as unknown as Record<string, unknown>);
  // Nobody watches a workflow step: the agent decides itself instead of waiting for an answer.
  if (context.unattended && request.toolName === questionToolName)
    return { behavior: 'deny', message: UNATTENDED_ANSWER, toolUseID };
  if (context.answer && question) {
    const answers = await context.answer({ ...request });
    return answers
      ? { behavior: 'allow', updatedInput: answeredInput(input, answers), toolUseID }
      : { behavior: 'deny', message: 'The user dismissed the question in Crewfloor', toolUseID };
  }
  return (await context.approve({ ...request }))
    ? { behavior: 'allow', updatedInput: input, toolUseID }
    : { behavior: 'deny', message: 'Denied by the user in Crewfloor', toolUseID };
}
