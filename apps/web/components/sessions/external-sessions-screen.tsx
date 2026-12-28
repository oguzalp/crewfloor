'use client';
import { useEffect, useState } from 'react';
import { Terminal } from 'lucide-react';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { Empty, PanelHeading, SearchBox, matching } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { useShowGuests } from '../office/show-guests';
import { LocalMonitoring } from './local-monitoring';
import { SessionNode } from './session-node';
import {
  filterSessions,
  shownStatuses,
  sessionSorts,
  sortSessions,
  type SessionSort,
} from './session-sort';

const SORT_KEY = 'cf-external-sessions-sort';

// Ported from the classic "Local agents" panel; external sessions are observation-only.
export function ExternalSessionsScreen() {
  const { snapshot, now, act, request, loading } = useWorkspace();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SessionSort>('recent');
  const [status, setStatus] = useState('all');
  // Deferred so the stored choice is read after hydration, like the other browser prefs.
  useEffect(() => {
    const timer = setTimeout(() => {
      const stored = localStorage.getItem(SORT_KEY);
      if (stored && stored in sessionSorts) setSort(stored as SessionSort);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const [showGuests, setShowGuests] = useShowGuests();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const local = snapshot.sessions.filter((s) => !s.managed);
  // #284: removal hides the session and deletes its captured content; a newer hook shows it again.
  const remove = (session: Record<string, any>) => {
    if (confirm(`Remove ${session.title} and its captured content? A new hook shows it again.`))
      void act(
        () => request(`/sessions/${encodeURIComponent(session.id)}`, undefined, 'DELETE'),
        'Session removed',
      );
  };
  const removeStale = () => {
    if (confirm('Remove every external session not seen in the last 24 hours?'))
      void act(
        () => request('/sessions/remove-stale', { hours: 24 }),
        (result: { removed: number }) => `Removed ${result.removed} sessions`,
      );
  };
  const statuses = shownStatuses(local, now);
  // A status no session has any more falls back to all.
  const shown = statuses.includes(status) ? status : 'all';
  // Sort and filter the top-level rows; subagents stay under their parent.
  const roots = sortSessions(
    filterSessions(
      matching(local, query).filter((s) => !s.parentId || !local.some((p) => p.id === s.parentId)),
      shown,
      now,
    ),
    sort,
    now,
  );

  return (
    <div className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-medium">External sessions</h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchBox value={query} onChange={setQuery} placeholder="Search local agents…" />
        <label className="flex shrink-0 items-center gap-2 text-sm whitespace-nowrap">
          <input
            type="checkbox"
            className="size-3.5 accent-accent"
            checked={showGuests}
            onChange={(e) => setShowGuests(e.target.checked)}
          />
          Show as guests in the office
        </label>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={loading}
          onClick={removeStale}
        >
          Remove stale sessions
        </Button>
      </div>
      <section className="panel">
        <PanelHeading
          title="Local agents"
          count={local.length}
          right={
            <div className="flex flex-wrap gap-2">
              <SelectField
                aria-label="Show sessions with status"
                value={shown}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="all">All statuses</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                aria-label="Sort sessions"
                value={sort}
                onChange={(e) => {
                  const next = e.target.value as SessionSort;
                  setSort(next);
                  localStorage.setItem(SORT_KEY, next);
                }}
              >
                {Object.entries(sessionSorts).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </SelectField>
            </div>
          }
        />
        {local.length ? (
          <div className="session-list">
            {!roots.length && <p className="subtle px-3 py-4">No sessions match.</p>}
            {roots.map((session) => (
              <SessionNode
                key={session.id}
                session={session}
                now={now}
                sessions={local}
                depth={0}
                expanded={expanded}
                toggle={toggle}
                onRemove={remove}
              />
            ))}
          </div>
        ) : (
          <Empty
            icon={Terminal}
            title="Follow agents started in your terminal or editor"
            description="Enable local monitoring below for Claude Code, Codex, and Cursor across all local projects. Restart existing sessions to load their hooks."
          />
        )}
      </section>
      <LocalMonitoring />
    </div>
  );
}
