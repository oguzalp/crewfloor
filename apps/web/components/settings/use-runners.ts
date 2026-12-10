'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Runner } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

/** `GET /runners` (#67); `runners` is null until the first answer. */
export function useRunners() {
  const { request } = useWorkspace();
  const [runners, setRunners] = useState<Runner[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request('/runners').then(
        (data: Runner[]) => {
          setRunners(data);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load]);
  return { runners, error, load };
}
