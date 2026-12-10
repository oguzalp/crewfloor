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

const CLOSED = 2;
const BACKOFFS = [1000, 2000, 4000, 8000, 10000];

export function connectEventStream(options: {
  url: string;
  onEvent: (event: EventRow) => void;
  onStatus: (status: 'live' | 'reconnecting') => void;
  EventSourceImpl?: EventSourceCtor;
  initialQuery?: string;
}): () => void {
  const EventSourceImpl = options.EventSourceImpl ?? (EventSource as unknown as EventSourceCtor);
  let lastCursor = 0;
  let attempt = 0;
  let closed = false;
  let source: EventSourceLike | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function open(query: string | undefined) {
    const target = query ? `${options.url}?${query}` : options.url;
    source = new EventSourceImpl(target);
    source.onopen = () => {
      attempt = 0;
      options.onStatus('live');
    };
    source.onmessage = (ev) => {
      const cursor = Number(ev.lastEventId) || 0;
      if (cursor <= lastCursor) return;
      lastCursor = cursor;
      const row = JSON.parse(ev.data) as EventRow;
      options.onEvent(row);
    };
    source.onerror = () => {
      if (closed) return;
      if (source?.readyState === CLOSED) {
        options.onStatus('reconnecting');
        scheduleReconnect();
      }
    };
  }

  function scheduleReconnect() {
    const delay = BACKOFFS[Math.min(attempt, BACKOFFS.length - 1)];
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
