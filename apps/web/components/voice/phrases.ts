import type { EventRow, RunLike } from '../shell/lib/activity';

type AgentLike = Record<string, any>;
export type Phrase = { agentId: string | null; agentName: string; text: string; urgent: boolean };

/** The spoken line for an event, or null for events that stay quiet. English only. */
export function phraseFor(event: EventRow, runs: RunLike[], agents: AgentLike[]): Phrase | null {
  const { type, data } = event;
  if (type === 'handoff') {
    const from = data.fromAgentName || 'The workflow';
    return say(data.toAgentId, data.toAgentName, `${from} handed off to ${data.toAgentName}.`);
  }
  const run = runs.find((r) => r.id === event.runId);
  const agent = agents.find((a) => a.id === run?.agentId);
  // Approval events sometimes arrive before the next /state refresh lists their run.
  const name = agent?.name || data.agentName;
  if (type === 'approval')
    return name
      ? { ...say(agent?.id, name, `${name} is waiting for your approval.`), urgent: true }
      : { agentId: null, agentName: '', text: 'A run is waiting for your approval.', urgent: true };
  // Agentless runs only speak approvals; everything else would be noise without a name.
  if (!name) return null;
  if (type === 'budget_stopped') return say(agent?.id, name, `${name} was stopped by the budget.`);
  if (type === 'artifact' && data.kind === 'merge')
    return say(agent?.id, name, `${name} merged the pull request.`);
  if (type === 'status' && data.status === 'completed')
    return say(agent?.id, name, `${name} finished the run.`);
  if (type === 'status' && data.status === 'failed')
    return say(agent?.id, name, `${name}'s run failed.`);
  return null;
}

const say = (agentId: string | undefined, agentName: string, text: string): Phrase => ({
  agentId: agentId ?? null,
  agentName,
  text,
  urgent: false,
});
