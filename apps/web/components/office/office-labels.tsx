'use client';
import { cn } from '../ui/utils';
import { guestText, statusText } from './list-model';
import type { OfficeAgent, OfficeModel } from './model';
import type { OfficeActions } from './office-list';
import { stateStyle, type OfficeState } from './state';

type Handlers = OfficeActions & { focusedZone: string | null };

/** HTML labels over the 3D figures; the scene positions every `[data-anchor]` element each frame. */
export function OfficeLabels({ model, ...handlers }: { model: OfficeModel } & Handlers) {
  return (
    <>
      {model.agents.map((agent) => (
        <AgentLabel key={agent.id} agent={agent} {...handlers} />
      ))}
      {model.agents.flatMap((agent) =>
        agent.subagents.map((sub) => (
          <div key={sub.id} data-anchor={`sub:${sub.id}`} className="office-label sub invisible">
            <span className="office-name">
              <i className="office-dot" style={{ background: 'var(--status-subagent)' }} />
              {sub.label}
            </span>
          </div>
        )),
      )}
      {model.guests.map((guest) => (
        <div
          key={guest.id}
          data-anchor={`guest:${guest.id}`}
          className="office-label sub invisible"
        >
          <button type="button" className="office-name" onClick={handlers.onGuest}>
            <i className="office-dot" style={{ background: 'var(--dept-shared)' }} />
            {guest.label}
            <span className="office-role">external session</span>
          </button>
          {guest.state !== 'idle' && <StatePill state={guest.state} text={guestText(guest)} />}
        </div>
      ))}
    </>
  );
}

function AgentLabel({
  agent,
  selectedId,
  focusedZone,
  onSelect,
  onApprovals,
}: { agent: OfficeAgent } & Handlers) {
  const { color } = stateStyle[agent.state];
  const pill = statusText(agent);
  return (
    <div
      data-anchor={`agent:${agent.id}`}
      className={cn('office-label invisible', selectedId === agent.id && 'selected')}
      style={{ opacity: focusedZone && focusedZone !== agent.zoneId ? 0.25 : 1 }}
    >
      {agent.bubble && (
        <button type="button" className="office-bubble" onClick={onApprovals}>
          {agent.bubble === 'budget' ? 'Budget limit' : 'Approval needed'}
        </button>
      )}
      <button
        type="button"
        className="office-name"
        aria-label={`${agent.name}: ${pill}`}
        onClick={() => onSelect(agent)}
      >
        <i className="office-dot" style={{ background: color }} />
        {agent.name}
        <span className="office-role">{agent.role}</span>
      </button>
      {(agent.state !== 'idle' || agent.note) && <StatePill state={agent.state} text={pill} />}
    </div>
  );
}

/** The coloured state pill under a figure's name. */
export function StatePill({
  state,
  text,
  className,
}: {
  state: OfficeState;
  text: string;
  className?: string;
}) {
  const { color, text: ink } = stateStyle[state];
  return (
    <span
      className={cn('office-state', className)}
      style={{
        color: ink,
        background: `color-mix(in srgb, ${color} 15%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 33%, transparent)`,
      }}
    >
      {text}
    </span>
  );
}
