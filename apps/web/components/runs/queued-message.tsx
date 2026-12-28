'use client';
import type { QueuedMessage as Message } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { ended } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

const over: Record<string, string> = {
  failed: 'Not sent, because the run failed',
  cancelled: 'Not sent, because the run was stopped',
  interrupted: 'Not sent, because the run was interrupted',
};
function label(status: string, error: string | null) {
  if (error) return `Not sent: ${error}`;
  if (over[status]) return over[status];
  return ended(status) ? 'Sending…' : 'Sent when this run ends';
}

/** A message that waits for its run to end (#224), or that stayed because the run did not finish. */
export function QueuedMessage({
  message,
  status,
  onChange,
  onEdit,
  onSent,
}: {
  message: Message;
  status: string;
  /** The message was sent or removed. */
  onChange: () => void;
  /** Takes the text back into the message box; without it there is no box to edit in. */
  onEdit?: (text: string) => void;
  onSent?: (runId: string) => void;
}) {
  const { act, request, loading } = useWorkspace();
  const url = `/runs/${message.runId}/message`;
  const remove = (then?: () => void, notice?: string) =>
    void act(async () => {
      // Refused once it was sent, so that an edited text never goes out twice.
      await request(url, undefined, 'DELETE').finally(onChange);
      then?.();
    }, notice);
  const send = () =>
    void act(async () => {
      const { runId } = await request(`${url}/send`, {}).finally(onChange);
      onSent?.(runId);
    });
  const held = !!message.error || !!over[status];
  return (
    <div role="group" aria-label="Waiting message" className="queued-message">
      <div className="min-w-0 flex-1">
        <p className={held ? 'queued-label queued-held' : 'queued-label'}>
          {label(status, message.error)}
        </p>
        <p className="queued-text">{message.prompt}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-1">
        {held && onEdit && (
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={send}>
            Send now
          </Button>
        )}
        {onEdit && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => remove(() => onEdit(message.prompt))}
          >
            Edit
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => remove(undefined, 'Message removed')}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}

/** A second message written during the run joins the first: one follow-up carries both. */
export const joined = (waiting: Message | null | undefined, text: string) =>
  waiting ? `${waiting.prompt}\n\n${text}` : text;
