import { createHash } from 'node:crypto';
import type { RunBrowser, RunMcpServer, RunPlugin, ToolSearchMode } from '@crewfloor/shared';

export type ConfigHashInput = {
  provider: string;
  model: string;
  effort: string | null | undefined;
  instructions: string;
  disallowedTools: string[];
  /** #26: absent or empty leaves the hash as it was before command rules. */
  allowedTools?: string[];
  toolSearch: ToolSearchMode | null;
  skills: { slug: string; revision: number }[];
  plugins: RunPlugin[];
  mcpServers: Pick<RunMcpServer, 'name' | 'tools'>[];
  subagents: unknown[];
  /** #285: absent leaves the hash as it was before agents had a browser. */
  browser?: RunBrowser | null;
};

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * SHA-256 of what a run's context is built from (#144). Lists are sorted so row order never
 * changes it; subagents keep the agent's order, which the agent chose.
 */
export function configHash(c: ConfigHashInput) {
  const canonical = {
    provider: c.provider,
    model: c.model,
    effort: c.effort ?? null,
    instructions: c.instructions,
    disallowedTools: [...c.disallowedTools].sort(byText),
    ...(c.allowedTools?.length ? { allowedTools: [...c.allowedTools].sort(byText) } : {}),
    toolSearch: c.toolSearch,
    skills: c.skills.map((s) => `${s.slug}@${s.revision}`).sort(byText),
    plugins: c.plugins.map((p) => `${p.name}@${p.version ?? ''}`).sort(byText),
    mcpServers: c.mcpServers
      .map((m) => ({ name: m.name, tools: m.tools ? [...m.tools].sort(byText) : null }))
      .sort((a, b) => byText(a.name, b.name)),
    subagents: c.subagents,
    ...(c.browser ? { browser: c.browser.withoutAsking } : {}),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
