type Diff = { text: string };

/** Between two looks at the folder, and at least ten times what one look takes. */
export const LIVE_DIFF_MS = 10_000;

/**
 * #225: shows a run's changes while the agent works. `touch()` after each finished tool call; the
 * folder is then compared at most every `every` ms, and only a diff that differs from the last one
 * goes out. What a continued worktree already held does not count as a change, so this is awaited
 * before the agent starts. A failing diff is skipped: the next call tries again and the run never
 * notices.
 */
export async function liveDiff<T extends Diff>(
  diff: () => Promise<T>,
  send: (diff: T) => Promise<void>,
  every = LIVE_DIFF_MS,
) {
  let last = await diff().then(
    (d) => d.text,
    () => null,
  );
  let stopped = false;
  let next = 0;
  let timer: NodeJS.Timeout | undefined;
  let look: Promise<void> | undefined;
  let again = false;

  const compare = async () => {
    const from = Date.now();
    try {
      const now = await diff();
      if (stopped || now.text === last) return;
      await send(now);
      last = now.text;
    } catch {
      /* Shown at the next look, or when the run ends. */
    } finally {
      next = Date.now() + Math.max(every, (Date.now() - from) * 10);
    }
  };
  const touch = () => {
    if (stopped || timer) return;
    // A change during a look may have been missed by it.
    if (look) {
      again = true;
      return;
    }
    timer = setTimeout(
      () => {
        timer = undefined;
        look = compare().then(() => {
          look = undefined;
          if (!again) return;
          again = false;
          touch();
        });
      },
      Math.max(0, next - Date.now()),
    );
  };
  return {
    touch,
    /** Waits for a look under way, so that the run's final diff is the last one sent. */
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await look;
    },
  };
}
