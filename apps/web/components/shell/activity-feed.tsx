'use client';
import { cn } from '../ui/utils';
import { feedRows } from './lib/feed-rows';
import { relative } from './lib/format';
import { Empty } from './common';
import { useWorkspace } from './workspace';

export function ActivityFeed() {
  const { activity, live, snapshot } = useWorkspace();
  const items = feedRows(activity, snapshot.runs);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs text-muted">
        <span className={cn('size-1.5 rounded-pill bg-faint', live && 'bg-status-done')} />
        {live ? 'Live updates' : 'Reconnecting'}
      </div>
      {items.length ? (
        <ul className="flex-1 overflow-y-auto">
          {items.map(({ id, described, count }) => (
            <li key={id} className="border-b border-line px-3 py-2 text-sm">
              <p>
                {described.text}
                {count > 1 && (
                  <span
                    className="ml-2 rounded-pill bg-panel-2 px-1.5 text-xs text-muted"
                    aria-label={`${count} times`}
                  >
                    ×{count}
                  </span>
                )}
              </p>
              <time className="text-xs text-faint">{relative(described.at)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="No activity yet" description="Agent events appear here as they happen." />
      )}
    </div>
  );
}
