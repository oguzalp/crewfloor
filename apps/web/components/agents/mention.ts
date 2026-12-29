import { matchMention } from '@crewfloor/shared';

type Named = { name: string };

/**
 * The agent name being typed after a leading `@`, up to the caret; null when there is none. Only a
 * leading `@` counts, as in `matchMention()`. A finished `@Name task` with the caret back inside
 * the name is not being typed.
 */
export function mentionQuery(text: string, caret: number, agents: Named[]) {
  const start = text.length - text.trimStart().length;
  if (text[start] !== '@' || caret <= start) return null;
  if (caret < text.length && matchMention(text, agents)) return null;
  const query = text.slice(start + 1, caret);
  return query.includes('\n') ? null : query;
}

/** Agents with a word of their name starting with the query; names that start with it come first. */
export function suggestAgents<T extends Named>(query: string, agents: T[]): T[] {
  const q = query.toLowerCase();
  const rank = ({ name }: T) => {
    const n = name.toLowerCase();
    if (n.startsWith(q)) return 0;
    return n.includes(` ${q}`) ? 1 : 2;
  };
  return agents
    .filter((a) => rank(a) < 2)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
