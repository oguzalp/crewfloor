export type EventRow = {
  id: string;
  runId: string | null;
  type: string;
  data: Record<string, any>;
  at: string;
  cursor?: number;
};

type EventSourceLike = {
  onopen: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string; lastEventId: string }) => void) | null;
  readyState: number;
  close(): void;
};
type EventSourceCtor = new (url: string) => EventSourceLike;

const CONNECTING = 0;
const CLOSED = 2;
const BACKOFFS = [1000, 2000, 4000, 8000, 10000];
/** A stream must stay open this long before the backoff starts over (#51). */
const STABLE_MS = 30000;

export function connectEventStream(options: {
  url: string;
  onEvent: (event: EventRow) => void;
  onStatus: (status: 'live' | 'reconnecting') => void;
  EventSourceImpl?: EventSourceCtor;
  initialQuery?: string;
  /** For tests: 0..1, spreads retries so many tabs don't reconnect at the same instant. */
  random?: () => number;
}): () => void {
  const EventSourceImpl = options.EventSourceImpl ?? (EventSource as unknown as EventSourceCtor);
  const random = options.random ?? Math.random;
  let lastCursor = 0;
  let attempt = 0;
  let openedAt = 0;
  let closed = false;
  let source: EventSourceLike | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function open(query: string | undefined) {
    const target = query ? `${options.url}?${query}` : options.url;
    source = new EventSourceImpl(target);
    source.onopen = () => {
      openedAt = Date.now();
      options.onStatus('live');
    };
    source.onmessage = (ev) => {
      const cursor = Number(ev.lastEventId) || 0;
      if (cursor <= lastCursor) return;
      let row: EventRow;
      try {
        row = JSON.parse(ev.data) as EventRow;
      } catch {
        // A bad frame is skipped; the cursor stays so later frames and resumes still work (#51).
        console.warn(`event stream: skipped an unreadable frame (cursor ${cursor})`);
        return;
      }
      lastCursor = cursor;
      options.onEvent(row);
    };
    source.onerror = () => {
      if (closed) return;
      if (openedAt && Date.now() - openedAt >= STABLE_MS) attempt = 0;
      openedAt = 0;
      // CONNECTING: the browser retries on its own, but the feed is not live meanwhile.
      if (source?.readyState === CONNECTING) options.onStatus('reconnecting');
      if (source?.readyState === CLOSED) {
        options.onStatus('reconnecting');
        scheduleReconnect();
      }
    };
  }

  function scheduleReconnect() {
    const base = BACKOFFS[Math.min(attempt, BACKOFFS.length - 1)];
    const delay = Math.round(base * (1 - 0.25 * random()));
    attempt += 1;
    retryTimer = setTimeout(() => {
      if (closed) return;
      open(lastCursor ? `after=${lastCursor}` : options.initialQuery);
    }, delay);
  }

  open(options.initialQuery);

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    source?.close();
  };
}
