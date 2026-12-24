import { owesReport, type Target, type Transition } from '@crewfloor/shared';

/**
 * #129: a workflow's routes as diagram edges. Pure, so the mapping is unit-tested. Every route of
 * a step's transition becomes an edge; routes from one step to the same node share one edge.
 */
export const START = 'start';
export const END = 'end';
export const ESCALATE = 'escalate';

export type FlowStep = { id: string; name: string; targetKind: string; transition: Transition };
export type RouteTone = 'success' | 'failed' | 'blocked' | 'neutral';
export type FlowEdge = {
  id: string;
  source: string;
  target: string;
  labels: string[];
  tone: RouteTone;
  /** A `back` route: it counts a loop. */
  loop: boolean;
};
type Route = { label: string; tone: RouteTone; to: Target };

/** The routes of one transition, in the order the editor shows them. */
export function routesOf(t: Transition): Route[] {
  const routes: Route[] = [];
  const add = (label: string, tone: RouteTone, to: Target | undefined) =>
    to && routes.push({ label, tone, to });
  add('', 'neutral', t.on_complete);
  add('pass', 'success', t.on_verdict?.pass);
  add('fail', 'failed', t.on_verdict?.fail);
  add('success', 'success', t.on_outcome?.success);
  add('failed', 'failed', t.on_outcome?.failed);
  add('blocked', 'blocked', t.on_outcome?.blocked);
  // A step that owes a report and has no blocked route escalates a `blocked` report (#106).
  if (owesReport(t) && !t.on_outcome?.blocked) add('blocked', 'blocked', { escalate: true });
  add('hand-off', 'neutral', t.on_handoff);
  add('needs work', 'failed', t.on_needs_work);
  add('yes', 'neutral', t.on_label?.yes);
  add('no', 'neutral', t.on_label?.no);
  return routes;
}

/** The node a route goes to, or null when it names no step of this workflow. */
function nodeOf(to: Target, idByName: Map<string, string>) {
  if ('end' in to) return END;
  if ('escalate' in to) return ESCALATE;
  return idByName.get('step' in to ? to.step : to.back) ?? null;
}

export function workflowEdges(steps: FlowStep[]): FlowEdge[] {
  const idByName = new Map(steps.map((s) => [s.name, s.id]));
  const edges = new Map<string, FlowEdge>();
  if (steps[0]) edges.set(`${START}->${steps[0].id}`, edge(START, steps[0].id, '', 'neutral'));
  for (const step of steps)
    for (const route of routesOf(step.transition)) {
      const target = nodeOf(route.to, idByName);
      if (!target) continue;
      const id = `${step.id}->${target}`;
      const known = edges.get(id);
      const next = known ?? edge(step.id, target, '', route.tone);
      if (known && known.tone !== route.tone) next.tone = 'neutral';
      if (route.label && !next.labels.includes(route.label)) next.labels.push(route.label);
      next.loop ||= 'back' in route.to;
      edges.set(id, next);
    }
  return [...edges.values()];
}

const edge = (source: string, target: string, label: string, tone: RouteTone): FlowEdge => ({
  id: `${source}->${target}`,
  source,
  target,
  labels: label ? [label] : [],
  tone,
  loop: false,
});

export type PathHandoff = { toStepId: string | null; reason: string };

/**
 * The nodes and edges an instance went through, from its hand-offs in order. Branch steps run
 * nothing and leave no hand-off, so a branch between two visited steps is filled in.
 */
export function instancePath(
  steps: FlowStep[],
  edges: FlowEdge[],
  handoffs: PathHandoff[],
  done: boolean,
) {
  const ids = new Set(edges.map((e) => e.id));
  const branches = steps.filter((s) => s.targetKind === 'branch').map((s) => s.id);
  const visited: string[] = [START];
  const push = (node: string) => {
    const last = visited[visited.length - 1];
    if (node === last) return;
    if (!ids.has(`${last}->${node}`)) {
      const via = branches.find((b) => ids.has(`${last}->${b}`) && ids.has(`${b}->${node}`));
      if (via) visited.push(via);
    }
    visited.push(node);
  };
  for (const h of handoffs) if (h.toStepId) push(h.toStepId);
  if (done) push(END);
  const pathEdges = new Set<string>();
  for (let i = 1; i < visited.length; i++) {
    const id = `${visited[i - 1]}->${visited[i]}`;
    if (ids.has(id)) pathEdges.add(id);
  }
  return { nodes: new Set(visited.length > 1 ? visited : []), edges: pathEdges };
}
