import { attemptLimiter } from './auth.js';

/**
 * Public tracker webhooks (#54): requests per client address and per source id, counted in
 * process like sign-in attempts. Generous, since a bulk edit in a tracker sends a burst; the
 * polling backstop picks up anything a 429 dropped.
 */
export const hookLimits = {
  ip: attemptLimiter(300, 60_000),
  source: attemptLimiter(600, 60_000),
};

/** Counts one delivery attempt; true when the caller is over a limit and must get a 429. */
export function hookThrottled(ip: string, sourceId: string, limits = hookLimits) {
  const source = sourceId.slice(0, 64);
  if (limits.ip.blocked(ip) || limits.source.blocked(source)) return true;
  limits.ip.fail(ip);
  limits.source.fail(source);
  return false;
}

type Entry = { close: () => void };

/**
 * Open live event streams (#54). Past `perKey` for one session, a new stream closes that
 * session's oldest (a reloaded tab can leave one behind until its socket times out); past
 * `total` a new stream is refused.
 */
export function streamRegistry(perKey: number, total: number) {
  const open = new Map<string, Set<Entry>>();
  let count = 0;
  const drop = (key: string, set: Set<Entry>, entry: Entry) => {
    if (!set.delete(entry)) return false;
    count -= 1;
    if (!set.size) open.delete(key);
    return true;
  };
  return {
    /** The release function, or undefined when the server is at its total. */
    admit(key: string, close: () => void): (() => void) | undefined {
      if (count >= total) return undefined;
      const set = open.get(key) ?? new Set<Entry>();
      open.set(key, set);
      while (set.size >= perKey) {
        const oldest = set.values().next().value!;
        drop(key, set, oldest);
        oldest.close();
      }
      const entry = { close };
      set.add(entry);
      count += 1;
      return () => void drop(key, set, entry);
    },
    size: () => count,
  };
}

export const eventStreams = streamRegistry(6, 1000);

/** Calls one personal API token may make a minute, over `/mcp` and the REST API together (#177, #83). */
export const CALLS_PER_MINUTE = 120;

// shortcut: per-process memory, resets on restart; move to PostgreSQL if the API ever scales out.
const windows = new Map<string, { start: number; count: number }>();

/** Counts one call; 0 when allowed, else the seconds until the token's minute window resets. */
export function takeCall(tokenId: string, now = Date.now(), limit = CALLS_PER_MINUTE) {
  const window = windows.get(tokenId);
  if (!window || now - window.start >= 60_000) {
    windows.set(tokenId, { start: now, count: 1 });
    return 0;
  }
  if (window.count >= limit) return Math.ceil((window.start + 60_000 - now) / 1000);
  window.count++;
  return 0;
}
