'use client';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { terminal, type Runtime } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { useWorkspace } from '../shell/workspace';
import { Composer, type Choice } from './composer';
import { ThreadHeader } from './thread-header';
import { TurnView, type Live } from './turn';
import {
  currentTool,
  liveText,
  runsAhead,
  sendBlock,
  type Conversation,
  type Turn,
} from './chat-model';

type Data = { conversation: Conversation; turns: Turn[] };

/** The live state of the latest run, from its events, while it is active. */
async function loadLive(request: (url: string) => Promise<any>, latest: Turn | undefined) {
  if (!latest || terminal(latest.status)) return undefined;
  const { events } = await request(`/runs/${latest.runId}`);
  return { text: liveText(events), tool: currentTool(events) };
}

/** One conversation: header, turns oldest first, inline states and the composer. */
export function Thread({ id, onChange }: { id: string; onChange: () => void }) {
  const { snapshot, request, act, setError, activity, now } = useWorkspace();
  const [data, setData] = useState<Data | null>(null);
  const [live, setLive] = useState<Live | undefined>();
  const [choice, setChoice] = useState<Choice>({ model: '', think: '' });

  const load = useCallback(
    () =>
      request(`/conversations/${id}`).then(async (next: Data) => {
        const nextLive = await loadLive(request, next.turns.at(-1));
        setData(next);
        setLive(nextLive);
      }),
    [id, request],
  );

  const latest = data?.turns.at(-1);
  const block = sendBlock(latest);
  // Reload on every live event and, while a reply is under way, on the workspace's 5 s tick.
  const latestEvent = activity[0]?.id;
  const tick = block === 'active' ? now : 0;
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load, setError, latestEvent, tick]);

  if (!data || data.conversation.id !== id)
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="animate-spin text-muted" />
      </div>
    );

  const { conversation, turns } = data;
  const agent = snapshot.agents.find((a) => a.id === conversation.agentId);
  const runtime = agent?.runtime as Runtime | undefined;
  const model = choice.model || agent?.model || '';
  const thinkUnsupported =
    runtime === 'openrouter' && latest?.appliedEffort === 'none' && latest.model === model;
  const archived = !!conversation.archivedAt;

  const send = async (prompt: string) => {
    let sent = false;
    await act(async () => {
      await request(`/conversations/${id}/messages`, {
        prompt,
        ...(choice.model && { model: choice.model }),
        ...(choice.think && { effort: choice.think }),
      });
      sent = true;
      await load();
      onChange();
    });
    return sent;
  };
  const archive = (value: boolean) =>
    void act(async () => {
      await request(`/conversations/${id}`, { archived: value }, 'PATCH');
      await load();
      onChange();
    });
  const stop = () =>
    void act(() => request(`/runs/${latest!.runId}/cancel`, {}), 'Cancellation requested');

  return (
    <section aria-label="Conversation" className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader conversation={conversation} turns={turns} agent={agent} onArchive={archive} />
      <ol className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
        {turns.map((turn, i) => (
          <TurnView
            key={turn.runId}
            turn={turn}
            live={i === turns.length - 1 ? live : undefined}
            ahead={runsAhead(snapshot.runs, turn.createdAt)}
          />
        ))}
      </ol>
      <div className="border-t border-line p-4">
        {archived && (
          <p className="pb-2 text-sm text-muted">
            This conversation is archived. Unarchive to continue.
          </p>
        )}
        <Composer
          agent={
            <Badge>
              <Lock size={10} /> {agent?.name ?? 'Unknown agent'}
            </Badge>
          }
          runtime={runtime}
          agentModel={agent?.model ?? ''}
          choice={choice}
          onChoice={setChoice}
          thinkUnsupported={thinkUnsupported}
          suggestions={turns.map((t) => t.model ?? '')}
          disabled={!!block || archived || !agent || !!agent.archivedAt}
          onSend={send}
          onStop={block === 'active' ? stop : undefined}
        />
      </div>
    </section>
  );
}
