import Link from 'next/link';
import { Activity } from 'lucide-react';
import { StatusBadge } from '../shell/common';

type Row = Record<string, any>;

// Ported from the classic board's local agent card. Local sessions live on External sessions.
export function LocalTaskCard({ session }: { session: Row }) {
  return (
    <article className="task-card local-task-card">
      <span className="task-code">LOCAL AGENT · {session.provider.toUpperCase()}</span>
      <h3>{session.title}</h3>
      <p title={session.path}>{session.path || 'Local project'}</p>
      <div className="task-meta">
        <span>{session.data?.activity || 'Working'}</span>
        <StatusBadge status={session.status} />
      </div>
      <Link className="text-button" href="/sessions">
        <Activity size={12} /> View agent details
      </Link>
    </article>
  );
}
