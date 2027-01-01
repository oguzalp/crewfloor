import {
  browserCallAllowed,
  classifyRequest,
  decide,
  UNATTENDED_DENIAL,
  type AdapterContext,
  type RunInput,
} from '@crewfloor/shared';
import { credentialPaths } from './config.js';
import { describeAction } from './permissions.js';

/** The callback id the CLI adapter registers for its PreToolUse hook (control protocol). */
export const PRE_TOOL_HOOK_ID = 'crewfloor_pre_tool_use';

/** The platform server's tools act only on this run and are gated by the API. */
const platformTool = (toolName: string) => toolName.startsWith('mcp__crewfloor__');

const answer = (permissionDecision: 'allow' | 'deny', reason: string) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse' as const,
    permissionDecision,
    permissionDecisionReason: reason,
  },
});
const deny = (reason: string) => answer('deny', reason);

/**
 * #111: Crewfloor's refusals as a PreToolUse hook. Claude Code runs PreToolUse hooks before
 * permission rules and modes, and a hook's deny holds in every mode, so a rule in the worktree's
 * `.claude/settings.json` (or the agent's own allow rules) can no longer run a call the agent's
 * permissions deny, such as a push to the default branch. In an attended run only denials are
 * answered here: an `ask` still reaches `canUseTool` and the approval inbox when Claude prompts.
 * An unattended run (`--permission-prompts none`, nothing to prompt) gets every classified call
 * answered: `allow` runs, `ask` is refused, or with `autoReview` left to Claude's auto mode.
 * `mcpGranted` is null when the run keeps the user's own MCP servers (agentless launches).
 */
export async function preToolUse(
  input: Pick<RunInput, 'permissions' | 'unattended' | 'autoReview' | 'commandRules' | 'browser'>,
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
  if (browserCallAllowed(input.browser, request, input.permissions?.write === 'allow'))
    return answer('allow', 'The agent may use its browser without asking');
  const { decision, reason } = decide(
    input.permissions,
    request,
    input.commandRules,
    credentialPaths(),
  );
  // Calls Crewfloor does not classify (TodoWrite, subagents, …) stay with Claude's own rules.
  if (decision !== 'deny' && !classifyRequest(request).length) return {};
  if (decision === 'allow')
    return input.unattended
      ? answer('allow', "Allowed by the agent's permissions in Crewfloor")
      : {};
  if (decision === 'ask') {
    if (!input.unattended || input.autoReview) return {};
    await context.emit('error', { message: UNATTENDED_DENIAL, toolName });
    context.onDenied?.(describeAction(request));
    return deny(UNATTENDED_DENIAL);
  }
  await context.emit('error', { message: `Permission denied: ${reason}`, toolName });
  context.onDenied?.(describeAction(request));
  return deny(`Permission denied in Crewfloor: ${reason}`);
}
