/**
 * Tidy-tree layout for the Agents org chart (#189). "You" is the root; agents
 * without a known manager report to it. Each subtree gets the width of its
 * leaves, and a parent is centred over its children. Cycles in `reportsTo`
 * are broken: an agent already placed is never visited twice.
 */
export type OrgAgent = { id: string; reportsTo?: string | null };
export type OrgPosition = { id: string; x: number; y: number; depth: number };
export type OrgEdge = { id: string; source: string; target: string };

export const ROOT_ID = 'you';
export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 76;
export const GAP_X = 24;
export const GAP_Y = 64;

export function layoutOrg(agents: OrgAgent[]) {
  const ids = new Set(agents.map((a) => a.id));
  const children = new Map<string, string[]>();
  for (const agent of agents) {
    const parent = agent.reportsTo && ids.has(agent.reportsTo) ? agent.reportsTo : ROOT_ID;
    children.set(parent, [...(children.get(parent) ?? []), agent.id]);
  }
  const positions: OrgPosition[] = [];
  const edges: OrgEdge[] = [];
  const placed = new Set<string>();
  let nextLeftX = 0;
  // Returns the x of the node's centre.
  const place = (id: string, depth: number): number => {
    placed.add(id);
    const kids = (children.get(id) ?? []).filter((kid) => !placed.has(kid));
    let centre: number;
    if (!kids.length) {
      centre = nextLeftX + NODE_WIDTH / 2;
      nextLeftX += NODE_WIDTH + GAP_X;
    } else {
      const xs = kids.map((kid) => {
        edges.push({ id: `${id}->${kid}`, source: id, target: kid });
        return place(kid, depth + 1);
      });
      centre = (xs[0] + xs[xs.length - 1]) / 2;
    }
    positions.push({ id, x: centre - NODE_WIDTH / 2, y: depth * (NODE_HEIGHT + GAP_Y), depth });
    return centre;
  };
  place(ROOT_ID, 0);
  // Agents caught in a reporting cycle never hang off the root; give them a row of their own.
  for (const agent of agents) if (!placed.has(agent.id)) place(agent.id, 1);
  return { positions, edges };
}
