'use client';
import { useEffect, useState } from 'react';
import type { DiscoveredItem, TaskStatus } from '@crewfloor/shared';
import { useWorkspace } from '../../shell/workspace';
import type { Draft } from './draft';

export type PreviewTask = { externalId: string; title: string; status: TaskStatus };
type Reply = { items?: DiscoveredItem[]; tasks?: PreviewTask[]; truncated?: boolean };

/**
 * One question answered by the runner through the API; `null` asks nothing. The API gives up
 * after 15 s with "runner offline" or "did not answer", which shows as `error`.
 */
export function useRunnerQuery(path: 'discover' | 'preview', body: object | null) {
  const { request } = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const key = body ? JSON.stringify(body) : '';
  const asked = `${attempt}:${key}`;
  const [reply, setReply] = useState<Reply & { asked: string; error?: string }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    request(`/task-sources/${path}`, JSON.parse(key))
      .then((r: Reply) => live && setReply({ ...r, asked }))
      .catch((e: Error) => live && setReply({ asked, error: e.message }));
    return () => {
      live = false;
    };
  }, [request, path, key, asked]);
  const current = reply?.asked === asked ? reply : undefined;
  return {
    items: current?.items ?? [],
    tasks: current?.tasks,
    truncated: !!current?.truncated,
    error: current?.error ?? '',
    loading: !!key && !current,
    retry: () => setAttempt((n) => n + 1),
  };
}

export type RunnerQuery = ReturnType<typeof useRunnerQuery>;

/** Lists `what` under `parent` for the draft's connection; nothing while `parent` is empty. */
export function useDiscover(draft: Draft, what: string, parent?: string) {
  const { kind, connectionId, site, email } = draft;
  return useRunnerQuery(
    'discover',
    parent === ''
      ? null
      : {
          kind,
          connectionId,
          what,
          parent,
          ...(kind === 'jira' ? { jira: { site: site.trim(), email: email.trim() || null } } : {}),
        },
  );
}
