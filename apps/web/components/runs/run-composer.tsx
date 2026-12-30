'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/button';
import { GrowingTextarea } from '../ui/growing-textarea';
import { Field } from '../shell/common';
import { ended } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { joined, QueuedMessage } from './queued-message';
import type { RunDetails } from './use-run';

/**
 * The run's message box. While the agent works the message is kept and sent when the run completes
 * (#224); afterwards it continues the session at once.
 */
export function RunComposer({ details, reload }: { details: RunDetails; reload: () => void }) {
  const { act, request, loading } = useWorkspace();
  const router = useRouter();
  const { run, queuedMessage, messageBlocked, newerRunId } = details;
  const [text, setText] = useState('');
  const over = ended(run.status);
  const open = over ? !!run.sessionId : !messageBlocked;
  const go = (id: string) => router.push(`/runs/${id}`);

  // The waiting message became a run: go along, unless another message is being written here.
  const waited = useRef<string | null>(null);
  useEffect(() => {
    if (queuedMessage) waited.current = queuedMessage.id;
    else if (waited.current && waited.current === newerRunId) {
      waited.current = null;
      if (!text.trim()) router.push(`/runs/${newerRunId}`);
    }
  }, [queuedMessage, newerRunId, text, router]);

  const send = async () => {
    const prompt = text.trim();
    if (!over) {
      await request(`/runs/${run.id}/message`, { prompt: joined(queuedMessage, prompt) }, 'PUT');
      setText('');
      return reload();
    }
    const next = await request(`/runs/${run.id}/continue`, { prompt });
    if (next?.id) go(next.id);
  };
  if (!open && !queuedMessage)
    return messageBlocked ? <p className="continue-form subtle">{messageBlocked}.</p> : null;
  return (
    <div className="continue-form">
      {queuedMessage && (
        <QueuedMessage
          message={queuedMessage}
          status={run.status}
          onChange={reload}
          onSent={go}
          onEdit={open ? (waiting) => setText(text ? `${waiting}\n\n${text}` : waiting) : undefined}
        />
      )}
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(send, over ? 'Continuation queued' : 'Sent when this run ends');
          }}
        >
          <Field label={over ? 'Continue this session' : 'Message the agent'}>
            <GrowingTextarea
              name="prompt"
              required
              rows={2}
              maxLength={60000}
              value={text}
              placeholder={
                over
                  ? 'What should the agent do next?'
                  : 'The agent gets this when the run ends. It is not interrupted.'
              }
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <Button size="sm" disabled={loading || !text.trim()}>
            {over ? 'Continue in this worktree' : 'Send when this run ends'}{' '}
            <ArrowRight size={14} />
          </Button>
        </form>
      )}
    </div>
  );
}
