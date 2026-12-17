import { decide, type AdapterContext, type RunInput } from '@crewfloor/shared';
import { describeAction } from './permissions.js';

/** The callback id the CLI adapter registers for its PreToolUse hook (control protocol). */
export const PRE_TOOL_HOOK_ID = 'crewfloor_pre_tool_use';

/** The platform server's tools act only on this run and are gated by the API. */
const platformTool = (toolName: string) => toolName.startsWith('mcp__crewfloor__');

const deny = (reason: string) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse' as const,
    permissionDecision: 'deny' as const,
    permissionDecisionReason: reason,
  },
});

/**
 * #111: Crewfloor's refusals as a PreToolUse hook. Claude Code runs PreToolUse hooks before
 * permission rules and modes, and a hook's deny holds in every mode, so a rule in the worktree's
 * `.claude/settings.json` (or the agent's own allow rules) can no longer run a call the agent's
 * permissions deny, such as a push to the default branch. Only denials are answered here: an
 * `ask` still reaches `canUseTool` and the approval inbox when Claude prompts, as before.
 * `mcpGranted` is null when the run keeps the user's own MCP servers (agentless launches).
 */
export async function preToolUse(
  input: Pick<RunInput, 'permissions'>,
  context: AdapterContext,
  hookInput: { tool_name?: unknown; tool_input?: unknown },
  mcpGranted: ((toolName: string) => boolean) | null,
) {
  const toolName = typeof hookInput.tool_name === 'string' ? hookInput.tool_name : '';
  if (!toolName || platformTool(toolName)) return {};
  if (mcpGranted && toolName.startsWith('mcp__') && !mcpGranted(toolName)) {
    await context.emit('error', { message: `MCP tool not granted: ${toolName}`, toolName });
    context.onDenied?.(toolName);
    return deny('This MCP tool is not granted to the agent in Crewfloor');
  }
  const request = { toolName, input: (hookInput.tool_input ?? {}) as Record<string, unknown> };
  const { decision, reason } = decide(input.permissions, request);
  if (decision !== 'deny') return {};
  await context.emit('error', { message: `Permission denied: ${reason}`, toolName });
  context.onDenied?.(describeAction(request));
  return deny(`Permission denied in Crewfloor: ${reason}`);
}
