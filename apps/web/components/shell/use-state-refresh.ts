import { useState } from 'react';
import { request } from '../../lib/api';
import { singleFlight } from './lib/single-flight';
import type { Snapshot } from './lib/snapshot';

/** A /state request that takes longer is dropped; the next poll asks again. */
const STATE_TIMEOUT_MS = 20000;

type Sinks = {
  setSnapshot: (s: Snapshot) => void;
  setAuth: (a: boolean) => void;
  setError: (e: string) => void;
};

/**
 * Reads /state one request at a time, each with a timeout, so a slow API never stacks them and an
 * older answer never lands after a newer one (#52). `mount()` returns the unmount cleanup, which
 * aborts the request in flight.
 */
export function createStateRefresh({ setSnapshot, setAuth, setError }: Sinks) {
  let lifetime = new AbortController();
  const refresh = singleFlight(async () => {
    const current = lifetime.signal;
    if (current.aborted) return;
    const signal = AbortSignal.any([current, AbortSignal.timeout(STATE_TIMEOUT_MS)]);
    try {
      setSnapshot(await request('/state', undefined, undefined, { signal }));
      setAuth(true);
    } catch (e: any) {
      if (current.aborted) return;
      if (e.name === 'TimeoutError') setError('The server is slow to answer; retrying');
      else if (e.status === 401) setAuth(false);
      else setError(e.message);
    }
  });
  const mount = () => {
    const controller = new AbortController();
    lifetime = controller;
    return () => controller.abort();
  };
  return { refresh, mount };
}

/** The workspace's /state reader; stable for the component's life. */
export function useStateRefresh(sinks: Sinks) {
  const [reader] = useState(() => createStateRefresh(sinks));
  return reader;
}
