import type { RunInput } from '@crewfloor/shared';

/**
 * Tool search can hide the tool's own description until the agent looks for it, so a run that has
 * `install_program` also says so in its instructions.
 */
export const INSTALL_PROMPT = `If a command fails because a program is not installed on this machine ("command not found"), call the \`install_program\` tool of the \`crewfloor\` MCP server with the program's name, then run the command again. It asks the user for approval and waits for the answer. Do this before you report the program as missing, also when you were only asked to run a command. If the user says no, go on without the program and say so.`;

/** Same condition as the tool itself: a platform token and a folder (`platformMcpServer`). */
export const withInstallPrompt = (
  input: Pick<RunInput, 'instructions' | 'platformToken' | 'path' | 'provider'>,
) =>
  input.platformToken && input.path && input.provider !== 'openrouter'
    ? [input.instructions, INSTALL_PROMPT].filter(Boolean).join('\n\n')
    : input.instructions;
