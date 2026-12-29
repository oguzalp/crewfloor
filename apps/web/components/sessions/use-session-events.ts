'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExternalSessionEvent, ExternalSessionUsage } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

const PAGE = 200;
type Page = {
  events: ExternalSessionEvent[];
  /** Cursor for the page before this one; null at the start of the session. */
  previous: number | null;
  /** Totals over every stored item of the session, not only this page (#238). */
  usage: ExternalSessionUsage | null;
};

/**
 * A session's stored events in order, newest page first (#242): `loadEarlier` puts the page before
 * it in front. While `live` holds it polls for newer events on the workspace refresh tick (5 s).
 */
export function useSessionEvents(sessionId: string, live: boolean) {
  const { request, setError, now } = useWorkspace();
  const [events, setEvents] = useState<ExternalSessionEvent[]>([]);
  const [usage, setUsage] = useState<ExternalSessionUsage | null>(null);
  const [earlier, setEarlier] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const lastSeq = useRef(0);
  const inFlight = useRef(false);

  const fetchPage = useCallback(
    async (query: string, show: (page: Page) => void) => {
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        const page: Page = await request(
          `/sessions/${encodeURIComponent(sessionId)}/events?${query}&limit=${PAGE}`,
        );
        show(page);
        setUsage(page.usage ?? null);
      } catch (e: any) {
        if (e.status === 404) setNotFound(true);
        else setError(e.message);
      } finally {
        inFlight.current = false;
        setLoaded(true);
      }
    },
    [request, sessionId, setError],
  );

  const fetchLatest = useCallback(
    () =>
      fetchPage('before=latest', (page) => {
        lastSeq.current = page.events.at(-1)?.seq ?? 0;
        setEvents(page.events);
        setEarlier(page.previous);
      }),
    [fetchPage],
  );
  const fetchNewer = useCallback(
    () =>
      fetchPage(`after=${lastSeq.current}`, (page) => {
        // The cursor only moves forward, so a page never repeats rows already shown.
        const fresh = page.events.filter((e) => e.seq > lastSeq.current);
        if (!fresh.length) return;
        lastSeq.current = fresh[fresh.length - 1].seq;
        setEvents((prev) => [...prev, ...fresh]);
      }),
    [fetchPage],
  );
  const loadEarlier = useCallback(async () => {
    if (earlier === null) return;
    await fetchPage(`before=${earlier}`, (page) => {
      setEvents((prev) => [...page.events.filter((e) => e.seq < earlier), ...prev]);
      setEarlier(page.previous);
    });
  }, [earlier, fetchPage]);

  useEffect(() => {
    const initial = setTimeout(() => void fetchLatest(), 0);
    return () => clearTimeout(initial);
  }, [fetchLatest]);

  useEffect(() => {
    if (!loaded || !live || notFound) return;
    const tick = setTimeout(() => void fetchNewer(), 0);
    return () => clearTimeout(tick);
  }, [now, loaded, live, notFound, fetchNewer]);

  return { events, usage, hasEarlier: earlier !== null, loaded, notFound, loadEarlier };
}
