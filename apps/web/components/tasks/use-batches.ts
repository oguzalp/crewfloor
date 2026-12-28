'use client';
import { useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';

type Row = Record<string, any>;

/** Running and paused batches; finished and cancelled ones are "past". */
export const isOpen = (batch: Row) => batch.status === 'running' || batch.status === 'paused';

/**
 * Backlog and goal runs. Refetches on the shell's 5-second tick and on every batch_* event of the
 * stream, because batches are not part of /state.
 */
export function useBatches() {
  const { request, now, activity, setError } = useWorkspace();
  const [batches, setBatches] = useState<Row[]>([]);
  const lastBatchEvent = activity.find((e) => e.type.startsWith('batch_'))?.id;
  useEffect(() => {
    request('/batches')
      .then(setBatches)
      .catch((e: Error) => setError(e.message));
  }, [request, setError, now, lastBatchEvent]);
  return { batches, setBatches };
}
export type Batches = ReturnType<typeof useBatches>;
