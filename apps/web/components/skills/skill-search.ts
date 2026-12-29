import type { HostPluginRow } from './plugin-format';

/** Whether any of the texts contains the query; letter case does not matter. */
const has = (query: string, ...texts: (string | null | undefined)[]) => {
  const q = query.trim().toLowerCase();
  return !q || texts.some((t) => t?.toLowerCase().includes(q));
};

/** Library and discovered skills: by name and description, not by their full Markdown. */
export const matchingSkills = <T extends { slug: string; description: string }>(
  rows: T[],
  query: string,
) => rows.filter((s) => has(query, s.slug, s.description));

/** Host plugins: by name, marketplace, and what they bring. */
export const matchingPlugins = (rows: HostPluginRow[], query: string) =>
  rows.filter((p) => {
    const { skills, agents, commands, hooks, mcpServers } = p.contents;
    const texts = skills.flatMap((s) => [s.name, s.description]);
    return has(
      query,
      p.name,
      p.marketplace,
      ...texts,
      ...agents,
      ...commands,
      ...hooks,
      ...mcpServers,
    );
  });

/** `/Users/me/.agents/skills/pdf/SKILL.md` → `~/.agents/skills`: where a skill was found, in short. */
export const skillSource = (path: string) =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, '~').replace(/\/[^/]+\/SKILL\.md$/i, '');
