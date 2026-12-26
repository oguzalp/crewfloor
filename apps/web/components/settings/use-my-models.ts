'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MyModelsView } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

const POLL_MS = 2000;
const MAX_POLLS = 60;

/** GET /models, read again while the runner checks prices. */
export function useMyModels() {
  const { request } = useWorkspace();
  const [view, setView] = useState<MyModelsView | null>(null);
  const [error, setError] = useState('');
  const polls = useRef(0);
  const load = useCallback(
    () =>
      request('/models').then(
        (data: MyModelsView) => {
          setView(data);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!view?.prices.refreshing) {
      polls.current = 0;
      return;
    }
    if (polls.current >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      void load();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [view, load]);
  return { view, error, load };
}
