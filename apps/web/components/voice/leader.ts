/** The slice of the Web Locks API the voice needs; injectable for tests. */
export type LockManagerLike = {
  request(
    name: string,
    options: { signal: AbortSignal },
    callback: () => Promise<void>,
  ): Promise<unknown>;
};

export const VOICE_LOCK = 'crewfloor-voice';

/**
 * #79: only one tab of a browser speaks. The tab that holds the lock speaks until it closes; the
 * next waiting tab then gets it. Without Web Locks every tab speaks, as before. Returns a release.
 */
export function holdVoiceLock(
  locks: LockManagerLike | undefined,
  onLeader: (leader: boolean) => void,
): () => void {
  if (!locks) {
    onLeader(true);
    return () => onLeader(false);
  }
  const abort = new AbortController();
  let release: (() => void) | undefined;
  locks
    .request(VOICE_LOCK, { signal: abort.signal }, () => {
      onLeader(true);
      return new Promise<void>((resolve) => (release = resolve));
    })
    // An aborted wait rejects; a tab that closes before its turn has nothing to do.
    .catch(() => undefined);
  return () => {
    abort.abort();
    onLeader(false);
    release?.();
  };
}
