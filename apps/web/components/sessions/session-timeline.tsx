import { formatTime } from '../../lib/format-date';
import type { ExternalSessionEvent } from '@crewfloor/shared';
import { Markdown } from '../ui/markdown';
import type { TimelineItem } from './session-timeline-model';
import { ToolChip } from './tool-chip';

const time = (event: ExternalSessionEvent) => <time>{formatTime(event.at)}</time>;

function Entry({ item }: { item: TimelineItem }) {
  if (item.type === 'trimmed')
    return (
      <p className="session-trimmed">
        Older content trimmed{item.count > 1 ? ` · ${item.count} items` : ''}
      </p>
    );
  if (item.type === 'tool')
    return <ToolChip toolName={item.toolName} call={item.call} result={item.result} />;
  const { event } = item;
  if (item.type === 'thinking')
    return (
      <details className="session-thinking">
        <summary>Thinking {time(event)}</summary>
        <pre>{event.text}</pre>
      </details>
    );
  if (item.type === 'notice')
    return (
      <div className="session-notice">
        <span>
          {event.toolName
            ? `Permission request · ${event.toolName}`
            : event.data?.compact === true
              ? 'Conversation compacted'
              : 'Notice'}
        </span>
        {time(event)}
        {event.text && <pre>{event.text}</pre>}
      </div>
    );
  return (
    <div className={`session-message ${item.type}`}>
      <div className="session-message-head">
        <span>{item.type === 'prompt' ? 'You' : 'Assistant'}</span>
        {time(event)}
      </div>
      {item.type === 'assistant' ? (
        <Markdown text={event.text ?? ''} />
      ) : (
        <p className="whitespace-pre-wrap">{event.text}</p>
      )}
    </div>
  );
}

/** The session's conversation and tool use in order, as `buildTimeline` grouped it. */
export function SessionTimeline({ items }: { items: TimelineItem[] }) {
  return (
    <div className="session-timeline">
      {items.map((item) => (
        <Entry
          key={item.type === 'tool' || item.type === 'trimmed' ? item.key : item.event.id}
          item={item}
        />
      ))}
    </div>
  );
}
