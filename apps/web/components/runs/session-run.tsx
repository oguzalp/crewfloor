'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ended, label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { Markdown } from '../ui/markdown';
import { conversationItems, type Item } from './conversation-model';
import type { RunImage } from '@crewfloor/shared';
import { RunImagesProvider } from './run-images';
import { RunItems } from './run-items';
import { RunPrompt } from './run-prompt';

type Row = Record<string, any>;

/** The other runs of the run's session, split at the run itself (#221); `version` loads again. */
export function useSessionRuns(id: string, version: string) {
  const { request, setError } = useWorkspace();
  const [loaded, setLoaded] = useState<{ id: string; runs: Row[] }>({ id: '', runs: [] });
  useEffect(() => {
    let alive = true;
    request(`/runs/${id}/session`).then(
      (runs: Row[]) => alive && setLoaded({ id, runs }),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [id, version, request, setError]);
  const runs = loaded.id === id ? loaded.runs : [];
  const self = runs.findIndex((r) => r.id === id);
  return self < 0
    ? { earlier: [], later: [] }
    : { earlier: runs.slice(0, self), later: runs.slice(self + 1) };
}

/** Another message of the same session: the request and the answer, its steps on request. */
export function SessionRun({ run }: { run: Row }) {
  const { act, request } = useWorkspace();
  const [steps, setSteps] = useState<{
    items: Item[];
    root: string | null;
    images: RunImage[];
  } | null>(null);
  const show = () =>
    void act(async () => {
      const d = await request(`/runs/${run.id}`);
      setSteps({
        items: conversationItems(d.run, d.events, d.approvals, d.hasOlder),
        root: d.run.worktree,
        images: d.images,
      });
    });
  return (
    <>
      <RunPrompt prompt={run.prompt} />
      {steps ? (
        <RunImagesProvider images={steps.images}>
          <RunItems items={steps.items} root={steps.root} />
        </RunImagesProvider>
      ) : run.reply ? (
        <Markdown text={run.reply} />
      ) : (
        <p className="subtle">
          {run.error || (ended(run.status) ? 'No answer.' : label(run.status))}
        </p>
      )}
      <div className="chat-run-links">
        {!steps && (
          <button type="button" onClick={show}>
            Show steps
          </button>
        )}
        <Link href={`/runs/${run.id}`}>Open run</Link>
      </div>
    </>
  );
}
