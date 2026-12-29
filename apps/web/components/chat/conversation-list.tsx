'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Plus } from 'lucide-react';
import { Avatar } from '../agents/org-chart';
import { stateStyle } from '../office/state';
import { departmentColor, relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { cn } from '../ui/utils';
import { runState } from './chat-model';

export type ListRow = {
  id: string;
  agentId: string;
  projectId: string;
  title: string;
  latestStatus: string | null;
  lastActivityAt: string;
};

const chip = (active: boolean) =>
  cn(
    'rounded-pill border border-line px-2.5 py-0.5 text-xs text-muted',
    active && 'border-accent text-text',
  );

/**
 * New chat, filter chips (All, one per agent, Archived) and one row per conversation. In a narrow
 * page (#228) only the first line shows until **Conversations** opens the rest.
 */
export function ConversationList({
  open,
  archived,
  selectedId,
}: {
  open: ListRow[];
  archived: ListRow[];
  selectedId?: string;
}) {
  const { snapshot } = useWorkspace();
  const [filter, setFilter] = useState('all');
  const [shown, setShown] = useState(false);
  const narrow = shown ? 'flex' : 'hidden @min-[720px]:flex';
  const agentIds = [...new Set(open.map((c) => c.agentId))];
  const agentOf = (id: string) => snapshot.agents.find((a) => a.id === id);
  const department = (id?: string) => snapshot.departments.find((d) => d.id === id)?.name;
  const rows =
    filter === 'archived'
      ? archived
      : filter === 'all'
        ? open
        : open.filter((c) => c.agentId === filter);
  return (
    <nav
      aria-label="Conversations"
      className="flex shrink-0 flex-col border-b border-line @min-[720px]:w-72 @min-[720px]:border-r @min-[720px]:border-b-0"
    >
      <div className="flex items-center justify-between gap-3 px-3 py-3">
        <h1 className="text-lg font-medium">Chat</h1>
        <button
          type="button"
          className="ml-auto flex items-center gap-1 text-sm text-muted @min-[720px]:hidden"
          aria-expanded={shown}
          onClick={() => setShown(!shown)}
        >
          Conversations <ChevronDown size={14} className={cn(shown && 'rotate-180')} />
        </button>
        <Link
          href="/chat"
          onClick={() => setShown(false)}
          className="flex items-center gap-1 text-sm text-accent"
        >
          <Plus size={14} /> New chat
        </Link>
      </div>
      <div
        className={cn('flex-wrap gap-1 px-3 pb-2', narrow)}
        role="group"
        aria-label="Chat filters"
      >
        {[{ id: 'all', name: 'All' }]
          .concat(agentIds.map((id) => ({ id, name: agentOf(id)?.name ?? 'Unknown agent' })))
          .concat({ id: 'archived', name: 'Archived' })
          .map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              className={chip(filter === f.id)}
              onClick={() => setFilter(f.id)}
            >
              {f.name}
            </button>
          ))}
      </div>
      <ul
        className={cn(
          'max-h-[40vh] flex-1 flex-col overflow-y-auto @min-[720px]:max-h-none',
          narrow,
        )}
      >
        {!rows.length && <li className="px-3 py-4 text-sm text-muted">No conversations yet.</li>}
        {rows.map((c) => {
          const agent = agentOf(c.agentId);
          const state = stateStyle[runState(c.latestStatus)];
          return (
            <li key={c.id}>
              <Link
                href={`/chat/${c.id}`}
                onClick={() => setShown(false)}
                aria-current={c.id === selectedId ? 'page' : undefined}
                className="flex items-center gap-2 px-3 py-2 hover:bg-panel-2 aria-[current=page]:bg-panel-2"
              >
                <Avatar
                  name={agent?.name ?? '?'}
                  color={departmentColor(department(agent?.departmentId) ?? 'shared')}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{c.title}</span>
                  <span className="block truncate text-xs text-faint">
                    {agent?.name ?? 'Unknown agent'} · {relative(c.lastActivityAt)}
                  </span>
                </span>
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: state.color }}
                  title={state.label}
                  aria-label={state.label}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
