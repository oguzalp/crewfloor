'use client';
import { formatTime } from '../../lib/format-date';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { ProviderIcon, StatusBadge } from '../shell/common';
import { relative } from '../shell/lib/format';
import { sessionFresh, sessionHref, sessionStatus } from './session-timeline-model';

type Row = Record<string, any>;

// Ported verbatim from classic SessionNode; shared by Agents and External sessions.
export function SessionNode({
  session,
  now,
  sessions,
  depth,
  expanded,
  toggle,
  onRemove,
}: {
  session: Row;
  now: number;
  sessions: Row[];
  depth: number;
  expanded: Set<string>;
  toggle: (id: string) => void;
  /** External sessions only (#284): hides the session; a newer hook brings it back. */
  onRemove?: (session: Row) => void;
}) {
  if (depth > 12) return null;
  const children = sessions.filter((s) => s.parentId === session.id && s.id !== session.id);
  const fresh = sessionFresh(session, now);
  const activities: Row[] = Array.isArray(session.data?.activities) ? session.data.activities : [];
  const open = expanded.has(session.id);
  return (
    <>
      <div className="session-row" style={{ paddingLeft: 20 + depth * 24 }}>
        <button
          className="icon-button"
          disabled={!children.length && !activities.length}
          aria-label={`Expand ${session.title}`}
          aria-expanded={open}
          onClick={() => toggle(session.id)}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <ProviderIcon name={session.provider} small />
        <div className="session-title">
          {session.managed ? (
            <strong>{session.title}</strong>
          ) : (
            <Link href={sessionHref(session.id)} className="hover:text-accent">
              <strong>{session.title}</strong>
            </Link>
          )}
          {session.path && <small title={session.path}>{session.path}</small>}
          {session.data?.activity && <small>{session.data.activity}</small>}
          <small>
            {session.managed ? 'Managed' : 'External · observation only'} ·{' '}
            {session.evidence === 'history'
              ? 'Stored history'
              : fresh
                ? 'Recent provider event'
                : 'Stale observation'}{' '}
            · {relative(session.lastSeen)}
          </small>
        </div>
        <StatusBadge status={sessionStatus(session, now)} />
        {onRemove && !session.managed && (
          <button
            className="icon-button"
            aria-label={`Remove ${session.title}`}
            title="Remove"
            onClick={() => onRemove(session)}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {open && activities.length > 0 && (
        <div className="local-activity" style={{ marginLeft: 24 + depth * 24 }}>
          <p className="subtle">Recent activity · continue or approve in the original provider</p>
          <ol>
            {activities
              .slice()
              .reverse()
              .map((entry) => (
                <li key={entry.id}>
                  <div>
                    <time>{formatTime(entry.at)}</time> {entry.activity}
                  </div>
                  {entry.message && <p className="assistant-message">{entry.message}</p>}
                </li>
              ))}
          </ol>
        </div>
      )}
      {open &&
        children.map((child) => (
          <SessionNode
            key={child.id}
            session={child}
            now={now}
            sessions={sessions}
            depth={depth + 1}
            expanded={expanded}
            toggle={toggle}
            onRemove={onRemove}
          />
        ))}
    </>
  );
}
