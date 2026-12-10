'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExternalSessionEvent, ExternalSessionUsage } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

const PAGE = 200;
type Page = {
  events: ExternalSessionEvent[];
  next: number | null;
  /** Totals over every stored item of the session, not only this page (#238). */
  usage: ExternalSessionUsage | null;
};

/**
 * A session's stored events, oldest first, a page at a time. Once every page is loaded it polls
 * for newer events on the workspace refresh tick (5 s) while `live` holds.
 */
export function useSessionEvents(sessionId: string, live: boolean) {
  const { request, setError, now } = useWorkspace();
  const [events, setEvents] = useState<ExternalSessionEvent[]>([]);
  const [usage, setUsage] = useState<ExternalSessionUsage | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const lastSeq = useRef(0);
  const inFlight = useRef(false);

  const fetchAfter = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const page: Page = await request(
        `/sessions/${encodeURIComponent(sessionId)}/events?after=${lastSeq.current}&limit=${PAGE}`,
      );
      // The cursor only moves forward, so a page never repeats rows already shown.
      const fresh = page.events.filter((e) => e.seq > lastSeq.current);
      if (fresh.length) {
        lastSeq.current = fresh[fresh.length - 1].seq;
        setEvents((prev) => [...prev, ...fresh]);
      }
      setHasMore(page.next !== null);
      setUsage(page.usage ?? null);
    } catch (e: any) {
      if (e.status === 404) setNotFound(true);
      else setError(e.message);
    } finally {
      inFlight.current = false;
      setLoaded(true);
    }
  }, [request, sessionId, setError]);

  useEffect(() => {
    const initial = setTimeout(() => void fetchAfter(), 0);
    return () => clearTimeout(initial);
  }, [fetchAfter]);

  useEffect(() => {
    if (!loaded || !live || hasMore || notFound) return;
    const tick = setTimeout(() => void fetchAfter(), 0);
    return () => clearTimeout(tick);
  }, [now, loaded, live, hasMore, notFound, fetchAfter]);

  return { events, usage, hasMore, loaded, notFound, loadMore: fetchAfter };
}
