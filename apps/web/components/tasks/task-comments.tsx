'use client';
import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { EmptyState } from '../ui/empty-state';
import { Markdown } from '../ui/markdown';
import { Button } from '../ui/button';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

type Comment = {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  origin: 'tracker' | 'crewfloor';
  unsent?: 'sending' | 'failed';
  error?: string | null;
};

/** Writes a comment (to the tracker, or the local thread); the text stays in the box if the request fails. */
function CommentForm({ taskId, local }: { taskId: string; local: boolean }) {
  const { request, act, loading } = useWorkspace();
  const [body, setBody] = useState('');
  // Kept until the request succeeds, so a retry cannot post twice.
  const [id, setId] = useState(() => crypto.randomUUID());
  return (
    <form
      className="flex flex-col items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void act(
          async () => {
            await request(`/tasks/${taskId}/comments`, { id, body });
            setBody('');
            setId(crypto.randomUUID());
          },
          local ? 'Comment added' : 'Comment queued for the next sync',
        );
      }}
    >
      <label className="field w-full">
        Add a comment
        <textarea
          rows={3}
          maxLength={30000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <Button size="sm" type="submit" disabled={loading || !body.trim()}>
        Comment
      </Button>
    </form>
  );
}

/** The task's thread: the tracker's (#220) or a local task's own (#94); reloaded on every refresh. */
export function TaskComments({ taskId, local = false }: { taskId: string; local?: boolean }) {
  const { request, now, loading } = useWorkspace();
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    request(`/tasks/${taskId}/comments`).then(
      (rows: Comment[]) => current && (setComments(rows), setError('')),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [request, taskId, now, loading]);
  return (
    <section className="flex flex-col gap-2" aria-label="Comments">
      <h3 className="text-sm font-semibold">Comments</h3>
      {error && <p className="subtle">Could not load comments: {error}</p>}
      {comments?.length === 0 && (
        <EmptyState
          icon={MessageSquare}
          title={local ? 'No comments yet.' : 'No comments in the tracker.'}
          className="py-6"
        />
      )}
      {comments?.map((c) => (
        <article key={c.id} className="flex flex-col gap-1 rounded-md bg-panel-2 p-3">
          <p className="text-xs text-muted">
            <span className="font-medium">{c.author}</span>
            {c.origin === 'crewfloor' && !local && ' · Crewfloor'} · {relative(c.createdAt)}
            {c.updatedAt !== c.createdAt && ' · edited'}
            {c.unsent === 'sending' && ' · waiting for the next sync'}
            {c.unsent === 'failed' && ` · not sent: ${c.error}`}
          </p>
          <Markdown text={c.body} />
        </article>
      ))}
      <CommentForm key={taskId} taskId={taskId} local={local} />
    </section>
  );
}
