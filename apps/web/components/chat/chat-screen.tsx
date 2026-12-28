'use client';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useWorkspace } from '../shell/workspace';
import { ConversationList, type ListRow } from './conversation-list';
import { NewChat } from './new-chat';
import { Thread } from './thread';

/** DESIGN#chat: conversations on the left, the open thread (or a new chat) on the right; below 720px on top. */
export function ChatScreen({ id }: { id?: string }) {
  const { request, setError, activity } = useWorkspace();
  const agentId = useSearchParams().get('agent') ?? undefined;
  const [lists, setLists] = useState<{ open: ListRow[]; archived: ListRow[] }>({
    open: [],
    archived: [],
  });
  const load = useCallback(
    () =>
      Promise.all([request('/conversations'), request('/conversations?archived=true')]).then(
        ([open, archived]) => setLists({ open, archived }),
      ),
    [request],
  );
  // Status dots follow the live stream, like the CEO tab.
  const latestEvent = activity[0]?.id;
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load, setError, latestEvent]);
  const reload = () => void load().catch((e: Error) => setError(e.message));

  return (
    <div className="@container h-full">
      <div className="flex h-full min-h-0 flex-col @min-[720px]:flex-row">
        <ConversationList open={lists.open} archived={lists.archived} selectedId={id} />
        {id ? (
          <Thread key={id} id={id} onChange={reload} />
        ) : (
          <NewChat key={agentId ?? ''} agentId={agentId} onCreated={reload} />
        )}
      </div>
    </div>
  );
}
