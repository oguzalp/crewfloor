'use client';
import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import type { FinishedTask } from './instance-model';

export type FinishedFilter = { q: string; status: string; days: string };
type Page = { total: number; tasks: FinishedTask[]; nextCursor: string | null };
export const FINISHED_PAGE = 25;
const MOST = 200;

const url = (workflowId: string, f: FinishedFilter, extra: Record<string, string>) => {
  const params = new URLSearchParams(extra);
  for (const [name, value] of Object.entries(f)) if (value) params.set(name, value);
  return `/workflows/${workflowId}/finished?${params}`;
};

/**
 * The tasks that finished a workflow, page by page. `version` changes when a task starts or
 * finishes: the rows already shown then load again, without going back to the first page.
 */
export function useFinished(workflowId: string, filter: FinishedFilter, version: string | null) {
  const { request, setError } = useWorkspace();
  const key = JSON.stringify([workflowId, filter]);
  const [state, setState] = useState<{ key: string; page: Page } | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useRef({ key: '', count: 0 });
  useEffect(() => {
    if (version === null) return;
    let alive = true;
    const [id, f] = JSON.parse(key) as [string, FinishedFilter];
    const count = shown.current.key === key ? shown.current.count : 0;
    const limit = String(Math.min(MOST, Math.max(FINISHED_PAGE, count)));
    request(url(id, f, { limit })).then(
      (page: Page) => {
        if (!alive) return;
        shown.current = { key, count: page.tasks.length };
        setState({ key, page });
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [key, version, request, setError]);
  const more = async () => {
    if (!state?.page.nextCursor) return;
    setBusy(true);
    try {
      const [id, f] = JSON.parse(state.key) as [string, FinishedFilter];
      const cursor = state.page.nextCursor;
      const next: Page = await request(url(id, f, { limit: String(FINISHED_PAGE), cursor }));
      const tasks = [...state.page.tasks, ...next.tasks];
      // Dropped when the filter changed or the rows loaded again meanwhile.
      setState((now) => {
        if (now !== state) return now;
        shown.current = { key: state.key, count: tasks.length };
        return { key: state.key, page: { ...next, tasks } };
      });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  // The rows of the last filter stay until the new ones arrive.
  return { page: state?.page ?? null, more, busy };
}
