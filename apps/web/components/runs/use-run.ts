'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Deliverable, QueuedMessage, RunImage, RunUsageSummary } from '@crewfloor/shared';
import { ended } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { mergeEvents } from './conversation-model';
import type { DecidedApproval } from './decided-approvals';
import type { RunTestSuite } from './run-tests';

type Row = Record<string, any>;
export type RunDetails = {
  run: Row;
  events: Row[];
  hasOlder: boolean;
  usage?: RunUsageSummary;
  approvals?: DecidedApproval[];
  tests?: RunTestSuite[];
  deliverables?: Deliverable[];
  images?: RunImage[];
  newerRunId?: string | null;
  queuedMessage?: QueuedMessage | null;
  /** Why the run takes no message while it works. */
  messageBlocked?: string | null;
};

/** One run, polled while the page is open; events once loaded stay, older ones load on request. */
export function useRun(id: string) {
  const { request, setError } = useWorkspace();
  const [details, setDetails] = useState<RunDetails | null>(null);
  const [missing, setMissing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const next = (await request(`/runs/${id}`)) as RunDetails;
    return { ...next, hasOlder: !!next.hasOlder };
  }, [id, request]);
  const show = useCallback(
    (next: RunDetails) =>
      setDetails((now) =>
        now && now.run.id === next.run.id ? { ...next, ...mergeEvents(now, next) } : next,
      ),
    [],
  );

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    // Every 2 s while the run is live or its message is about to go out, every 15 s after that
    // (late events still arrive);
    // an unknown run stops polling.
    const poll = async () => {
      try {
        const next = await load();
        if (!alive) return;
        show(next);
        const sending = next.run.status === 'completed' && next.queuedMessage?.error === null;
        timer = setTimeout(poll, ended(next.run.status) && !sending ? 15000 : 2000);
      } catch (e: any) {
        if (!alive) return;
        if (e.status === 404) return setMissing(id);
        setError(e.message);
        timer = setTimeout(poll, 5000);
      }
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, load, show, setError]);

  /** A decision on a file shows at once, not at the next poll. */
  const reload = () => void load().then(show, (e: Error) => setError(e.message));

  const before = details?.events[0]?.cursor;
  const loadOlder = useCallback(async () => {
    if (before === undefined) return;
    try {
      const page = await request(`/runs/${id}/events?before=${before}`);
      setDetails((now) =>
        // A poll that started over in the meantime no longer begins at this cursor.
        now?.run.id === id && now.events[0]?.cursor === before
          ? { ...now, events: [...page.events, ...now.events], hasOlder: page.hasOlder }
          : now,
      );
    } catch (e: any) {
      setError(e.message);
    }
  }, [before, id, request, setError]);

  return {
    details: details?.run.id === id ? details : null,
    missing: missing === id,
    reload,
    loadOlder,
  };
}
