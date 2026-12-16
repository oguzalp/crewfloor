/**
 * #109: counts the actions an unattended step had refused. At the limit its signal aborts, so the
 * provider stops and the run reports `blocked` with the refused actions instead of retrying them
 * until its budget is gone. `limit` null (an attended run) counts nothing.
 */
export function denialBudget(limit: number | null) {
  const stop = new AbortController();
  const denied: string[] = [];
  return {
    signal: stop.signal,
    denied,
    get stopped() {
      return stop.signal.aborted;
    },
    add(action: string) {
      if (limit === null || stop.signal.aborted) return;
      denied.push(action);
      if (denied.length >= limit) stop.abort();
    },
  };
}
