'use client';
import { useEffect, useRef, useState } from 'react';
import { PanelHeading } from '../shell/common';
import { Button } from '../ui/button';
import { cn } from '../ui/utils';
import { announcements, guestText, listSections, statusText, type Announced } from './list-model';
import { StatePill } from './office-labels';
import type { OfficeAgent, OfficeModel } from './model';

export type OfficeActions = {
  selectedId: string | null;
  onSelect: (agent: OfficeAgent) => void;
  onApprovals: () => void;
  onGuest: () => void;
};

/** The accessible 2D Office: the same model as the 3D scene, as keyboard-operable rows. */
export function OfficeList({ model, ...actions }: { model: OfficeModel } & OfficeActions) {
  const message = useAnnouncer(model.agents);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-6">
      <div className="flex max-w-4xl flex-col gap-4">
        {listSections(model).map(({ zone, agents }) => (
          <section key={zone.id} className="panel" aria-label={zone.name}>
            <PanelHeading title={zone.name} count={agents.length} />
            {agents.length ? (
              <ul>
                {agents.map((agent) => (
                  <AgentRow key={agent.id} agent={agent} {...actions} />
                ))}
              </ul>
            ) : (
              <p className="px-3 pb-3 text-sm text-muted">No agents</p>
            )}
          </section>
        ))}
        {model.guests.length > 0 && (
          <section className="panel" aria-label="Lounge">
            <PanelHeading title="Lounge" count={model.guests.length} />
            <ul>
              {model.guests.map((guest) => (
                <li
                  key={guest.id}
                  className="flex items-center gap-3 border-t border-line px-3 py-2"
                >
                  <button type="button" className="text-sm" onClick={actions.onGuest}>
                    {guest.label}
                    <span className="ml-2 text-faint">external session</span>
                  </button>
                  <StatePill state={guest.state} text={guestText(guest)} className="ml-auto" />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <div aria-live="polite" className="sr-only">
        {message}
      </div>
    </div>
  );
}

/** The latest status changes for the polite live region, rate-limited per agent. */
function useAnnouncer(agents: OfficeAgent[]) {
  const seen = useRef<Announced>(new Map());
  const [message, setMessage] = useState('');
  useEffect(() => {
    const said = announcements(seen.current, agents, Date.now());
    if (said.length) setMessage(said.join('. '));
  }, [agents]);
  return message;
}

function AgentRow({
  agent,
  selectedId,
  onSelect,
  onApprovals,
}: { agent: OfficeAgent } & OfficeActions) {
  return (
    <li className="border-t border-line">
      <div
        className={cn('flex items-center gap-3 px-3 py-2', selectedId === agent.id && 'bg-panel-2')}
      >
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-medium"
          style={{ background: `color-mix(in srgb, ${agent.color} 25%, transparent)` }}
        >
          {agent.name.slice(0, 1)}
        </span>
        <button
          type="button"
          className="flex min-w-0 flex-col items-start text-left"
          aria-current={selectedId === agent.id || undefined}
          onClick={() => onSelect(agent)}
        >
          <span className="text-sm font-medium">{agent.name}</span>
          <span className="text-xs text-muted">{agent.role}</span>
        </button>
        <StatePill state={agent.state} text={statusText(agent)} className="ml-auto" />
        {agent.bubble && (
          <Button variant="outline" size="sm" onClick={onApprovals}>
            {agent.bubble === 'budget' ? 'Budget limit' : 'Approval needed'}
          </Button>
        )}
      </div>
      {agent.subagents.length > 0 && (
        <ul aria-label={`Subagents of ${agent.name}`}>
          {agent.subagents.map((sub) => (
            <li
              key={sub.id}
              className="flex items-center gap-2 py-1.5 pr-3 pl-13 text-xs text-muted"
            >
              <i className="office-dot" style={{ background: 'var(--status-subagent)' }} />
              {sub.label}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
