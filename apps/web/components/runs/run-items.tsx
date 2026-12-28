import { CircleAlert, Info } from 'lucide-react';
import { cn } from '../ui/utils';
import { Markdown } from '../ui/markdown';
import type { Item } from './conversation-model';
import { ToolGroup } from './tool-group';

function Notice({ item }: { item: Extract<Item, { type: 'notice' }> }) {
  const Icon = item.tone === 'error' ? CircleAlert : Info;
  return (
    <div className={cn('chat-notice', item.tone)}>
      <Icon size={14} />
      {item.detail ? (
        <details>
          <summary>{item.text}</summary>
          <pre>{item.detail}</pre>
        </details>
      ) : (
        <span>{item.text}</span>
      )}
    </div>
  );
}

/** What happened in a run, in order: the agent's words, its tool lines and notices. */
export function RunItems({ items, root }: { items: Item[]; root?: string | null }) {
  return items.map((item) =>
    item.type === 'text' ? (
      <Markdown key={item.key} text={item.text} />
    ) : item.type === 'tools' ? (
      <ToolGroup key={item.key} calls={item.calls} root={root} />
    ) : (
      <Notice key={item.key} item={item} />
    ),
  );
}
