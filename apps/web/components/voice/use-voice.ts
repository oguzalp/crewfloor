import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventRow } from '../shell/lib/activity';
import type { Snapshot } from '../shell/lib/snapshot';
import { browserSpeak, createSpeaker } from './speaker';

const KEY = 'am-voice';

/** Global voice toggle (off by default, kept in localStorage) and the event handler that speaks. */
export function useVoice(snapshot: Snapshot) {
  const [on, setOnState] = useState(false);
  const [speaker] = useState(() => createSpeaker(browserSpeak));
  const latest = useRef({ on, snapshot, since: Infinity });

  useEffect(() => {
    // Deferred so the initial read does not set state synchronously inside the effect body.
    const initial = setTimeout(() => setOnState(localStorage.getItem(KEY) === 'on'), 0);
    // The stream replays its recent tail on connect; only events after this moment are spoken.
    latest.current.since = Date.now();
    return () => clearTimeout(initial);
  }, []);
  useEffect(() => {
    latest.current.on = on;
    latest.current.snapshot = snapshot;
  }, [on, snapshot]);

  const setOn = useCallback((value: boolean) => {
    localStorage.setItem(KEY, value ? 'on' : 'off');
    setOnState(value);
  }, []);

  const onEvent = useCallback(
    (event: EventRow) => {
      const { on, snapshot, since } = latest.current;
      if (Date.parse(event.at) < since) return;
      speaker(event, { on, runs: snapshot.runs, agents: snapshot.agents });
    },
    [speaker],
  );

  return { on, setOn, onEvent };
}
