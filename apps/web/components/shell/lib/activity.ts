import { formatDateTime } from '../../../lib/format-date';
import { categoryNames, label, short, usd } from './format';
import type { EventRow } from './event-stream';

export type { EventRow };
export type RunLike = Record<string, any>;
export type Activity = { text: string; tags: string[]; at: string; runId: string | null };

const prompt = (runs: RunLike[], runId: string | null) => {
  const run = runs.find((r) => r.id === runId);
  const p = run?.prompt || '';
  return p.length > 40 ? `${p.slice(0, 40)}…` : p;
};

/** "month project budget": budget events carry scope and period but no label. */
export const budgetName = (b: Record<string, unknown>) =>
  `${String(b.period)} ${String(b.scope)} budget`;

function resolvedText({ data, runId }: EventRow, runs: RunLike[]) {
  if (data.kind === 'budget')
    return data.decision === 'allow'
      ? `Allowed run «${prompt(runs, runId)}» past the budget`
      : `Kept waiting: ${data.title}`;
  if (data.kind === 'routine')
    return data.decision === 'allow' ? `Confirmed: ${data.title}` : `Skipped: ${data.title}`;
  if (data.kind === 'plan')
    return data.decision === 'allow' ? 'Plan approved: the work starts' : 'Plan dismissed';
  if (data.kind === 'workflow')
    return data.decision === 'allow'
      ? `Workflow continued: ${data.title}`
      : `Workflow stopped: ${data.title}`;
  if (data.decision === 'deny') return `Rejected: ${data.title}`;
  // `remembered` lists only categories that actually changed from ask to allow.
  if (data.remembered?.length)
    return `Always allowed ${categoryNames(data.remembered)} for ${data.agentName || 'the agent'}`;
  return `Approved: ${data.title}`;
}

/** Maps a raw event row to its Activity feed line, or null for event types that would flood it. */
export function describeEvent(event: EventRow, runs: RunLike[]): Activity | null {
  const { type, data, at, runId } = event;
  const base = { at, runId };
  switch (type) {
    case 'status':
      return {
        ...base,
        text: `Run «${prompt(runs, runId)}» is now ${label(data.status)}`,
        tags: [type],
      };
    case 'tool':
      return { ...base, text: `Using ${data.toolName || 'a tool'}`, tags: [type] };
    case 'approval':
      return {
        ...base,
        text: `Permission requested: ${data.toolName || data.method || 'provider permission'}`,
        tags: ['approval'],
      };
    case 'error':
      return { ...base, text: data.message || 'An error occurred', tags: [type] };
    case 'session': {
      // An external session falling back to "unknown" says nothing new and,
      // with hundreds of local sessions, buried every other line (#189). The
      // External sessions page still shows the status.
      // An event with no status at all used to read "… is undefined".
      if (!data.status || (!data.managed && data.status === 'unknown')) return null;
      const kind = data.managed ? 'Managed' : 'External';
      // An external line names its folder, so two sessions of one provider read apart (#283).
      const folder = data.path ? String(data.path).split('/').filter(Boolean).pop() : '';
      const name = runId
        ? `session ${short(runId)}`
        : `${data.title || 'session'}${folder ? ` in ${folder}` : ''}`;
      return {
        ...base,
        text: `${kind} ${name} is ${label(data.status)}`,
        tags: [type, kind.toLowerCase()],
      };
    }
    case 'budget_warning':
      return {
        ...base,
        text: `Budget warning: ${usd(Number(data.committedUsd))} of ${usd(Number(data.limitUsd))} committed (${budgetName(data)})`,
        tags: ['budget'],
      };
    case 'budget_stopped':
      return {
        ...base,
        // Two shapes: a Codex run stopped at its cap, or a run blocked at dispatch.
        text:
          'actualUsd' in data
            ? `Run stopped at its ${usd(Number(data.capUsd))} cap after ${usd(Number(data.actualUsd))}`
            : `Run blocked: ${usd(Number(data.committedUsd))} committed + ${usd(Number(data.capUsd))} for this run > ${usd(Number(data.limitUsd))} (${budgetName(data)})`,
        tags: ['budget'],
      };
    case 'approval_resolved':
      return {
        ...base,
        text: resolvedText(event, runs),
        tags: [
          data.kind === 'budget'
            ? 'budget'
            : data.kind === 'routine'
              ? 'schedule'
              : data.kind === 'workflow'
                ? 'handoff'
                : 'approval',
        ],
      };
    case 'schedule_skipped':
      return {
        ...base,
        text: `Skipped ${data.name} at ${formatDateTime(data.occurrence)}`,
        tags: ['schedule'],
      };
    case 'handoff': {
      // A workflow's start has no previous agent: "Workflow → Ada: Develop (idle)".
      return {
        ...base,
        // #27: a branch step in between shows its label check: "needs-scoping: yes → Scope".
        // #178: a merge step that sends work back says why: "Merge → Ada: … · check test failed".
        text: `${data.branch ? `${data.branch.label}: ${data.branch.matched ? 'yes' : 'no'} · ` : ''}${(data.why && data.fromStep) || data.fromAgentName || 'Workflow'} → ${data.toAgentName}: ${data.toStep} (${data.pick})${data.why ? ` · ${data.why}` : ''}`,
        tags: ['handoff'],
      };
    }
    case 'external':
      // An external MCP client (#177): written for every write and every refused call.
      return {
        ...base,
        text:
          data.outcome === 'ok'
            ? `${data.tokenName} called ${data.tool}`
            : `${data.tokenName}: ${data.tool} refused (${label(data.outcome)})`,
        tags: ['external'],
      };
    case 'doctor':
      // A doctor fix or its Undo from Settings → Doctor (#145c).
      return {
        ...base,
        text:
          data.action === 'undo'
            ? `Undid doctor fix for ${data.agentName}: ${data.title}`
            : `Doctor fixed ${data.agentName}: ${data.title}`,
        tags: ['doctor'],
      };
    case 'message':
    case 'usage':
      return null;
    default:
      return null;
  }
}
