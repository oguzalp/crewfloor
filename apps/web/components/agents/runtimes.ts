import type { Runtime } from '@crewfloor/shared';

export const runtimes: Record<Runtime, { label: string; description: string }> = {
  claude: {
    label: 'Claude Agent SDK',
    description: 'Coding agents: files, Bash, git, subagents, hooks, MCP.',
  },
  codex: {
    label: 'Codex CLI',
    description: 'Code with OpenAI Codex; its own sandbox and approvals.',
  },
  openrouter: {
    label: 'OpenRouter',
    description: 'Any catalog model; tool calling and MCP for non-coding work.',
  },
};

/**
 * #29: what an agent actually runs on. A Claude agent on a local sign-in runs the Claude Code CLI,
 * not the Agent SDK (ADR 0001), so its label follows the connection.
 */
export function runtimeLabel(
  agent: { runtime?: string; connectionId?: string | null },
  connections: Record<string, any>[],
) {
  const kind = connections.find((c) => c.id === agent.connectionId)?.kind;
  if (agent.runtime === 'claude' && kind === 'claude_local_login') return 'Claude Code CLI';
  return runtimes[agent.runtime as Runtime]?.label ?? agent.runtime ?? '';
}
