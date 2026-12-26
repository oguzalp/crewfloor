'use client';
import { useEffect, useRef, useState } from 'react';
import type { ModelCatalogView, Runtime } from '@crewfloor/shared';
import { request } from '../../lib/api';

const POLL_MS = 3000;
const MAX_POLLS = 20;

/**
 * The model list for a runtime and connection (#103): the provider's cached list, else the built-in
 * one. Polls while the runner loads it; `refresh` asks for a new list.
 */
export function useModelCatalog(runtime: Runtime, connectionId: string | null) {
  // Tagged with its query, so a list for the previous runtime or connection is never shown.
  const [loaded, setLoaded] = useState<{ query: string; view: ModelCatalogView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const polls = useRef(0);
  const query = `/model-catalog?runtime=${runtime}${connectionId ? `&connectionId=${connectionId}` : ''}`;
  // `tick` reloads while the runner loads the list; each load is dropped once the query changes.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    request(query).then(
      (view: ModelCatalogView) => alive && (setLoaded({ query, view }), setError(null)),
      (e: Error) => alive && setError(e.message || 'Could not load models'),
    );
    return () => {
      alive = false;
    };
  }, [query, tick]);
  useEffect(() => {
    polls.current = 0;
  }, [query]);
  const view = loaded?.query === query ? loaded.view : null;
  useEffect(() => {
    if (!view?.refreshing || polls.current >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      setTick((t) => t + 1);
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [view]);
  const refresh = async () => {
    try {
      polls.current = 0;
      setLoaded({
        query,
        view: await request('/model-catalog/refresh', { runtime, connectionId }),
      });
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'Could not refresh models');
    }
  };
  /** Lists a picked model in My models (#204); the choice itself stands if that fails. */
  const addToMine = async (modelId: string, name: string | null) => {
    if (!view?.provider || view.mine.includes(modelId)) return;
    try {
      await request('/models', { provider: view.provider, modelId, name });
      setTick((t) => t + 1);
    } catch (e: any) {
      setError(e?.message ?? 'Could not add the model to My models');
    }
  };
  return { view, error, refresh, addToMine };
}
