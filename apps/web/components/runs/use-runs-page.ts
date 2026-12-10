'use client';
import { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;
export type RunsFilter = {
  archived?: boolean;
  projectId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  /** Changes when the list must load again, e.g. a run was archived or restored. */
  version?: number;
};

const query = (f: RunsFilter, cursor: string | null) => {
  const params = new URLSearchParams({ archived: String(!!f.archived) });
  if (f.projectId) params.set('projectId', f.projectId);
  if (f.conversationId) params.set('conversationId', f.conversationId);
  if (f.taskId) params.set('taskId', f.taskId);
  if (cursor) params.set('cursor', cursor);
  return `/runs-page?${params}`;
};

/**
 * Runs from the server for one filter, page by page (`/runs-page`), so lists reach past the
 * snapshot's newest 200. `enabled` false loads nothing; a new filter starts again.
 */
export function useRunsPage(filter: RunsFilter, enabled = true) {
  const { request, setError } = useWorkspace();
  const key = JSON.stringify(filter);
  const [state, setState] = useState<{ key: string; runs: Row[]; next: string | null } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    request(query(JSON.parse(key), null)).then(
      (page: { runs: Row[]; nextCursor: string | null }) =>
        alive && setState({ key, runs: page.runs, next: page.nextCursor }),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [key, enabled, request, setError]);
  const current = state?.key === key ? state : null;
  const more = useCallback(async () => {
    if (!current?.next) return;
    setBusy(true);
    try {
      const page = await request(query(JSON.parse(key), current.next));
      setState({ key, runs: [...current.runs, ...page.runs], next: page.nextCursor });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [current, key, request, setError]);
  return { runs: current?.runs ?? null, hasMore: !!current?.next, more, busy };
}

/** The snapshot's live runs first (fresher), then older ones from the server, once each. */
export const mergeRuns = (live: Row[], loaded: Row[] | null) => {
  const ids = new Set(live.map((r) => r.id));
  return [...live, ...(loaded ?? []).filter((r) => !ids.has(r.id))];
};
