import { useEffect, useRef, useState } from 'react';
import { connectEventStream } from './lib/event-stream';
import type { EventRow } from './lib/activity';
import { sessionKey } from './lib/feed-rows';

const KEPT = 200;

export function useEventStream(enabled: boolean, onEvent?: (event: EventRow) => void) {
  const [activity, setActivity] = useState<EventRow[]>([]);
  const [live, setLive] = useState(false);
  const onEventRef = useRef(onEvent);
  // Each session's last status kept in the window, so hook repeats don't crowd it (#283).
  const sessionStatus = useRef(new Map<string, unknown>());
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled) return;
    const close = connectEventStream({
      url: '/api/v1/events',
      initialQuery: `tail=${KEPT}`,
      onEvent: (event) => {
        onEventRef.current?.(event);
        // message/usage rows never render (see describeEvent); don't let them crowd the cap.
        if (event.type === 'message' || event.type === 'usage') return;
        const key = sessionKey(event);
        if (key) {
          if (sessionStatus.current.get(key) === event.data.status) return;
          sessionStatus.current.set(key, event.data.status);
        }
        setActivity((prev) => [event, ...prev].slice(0, KEPT));
      },
      onStatus: (status) => setLive(status === 'live'),
    });
    return close;
  }, [enabled]);

  return { activity, live };
}
