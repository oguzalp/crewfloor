import type { NotificationItem } from '@crewfloor/shared';

type Answer = { now: string; items: NotificationItem[] };

/** How long the first item waits for others, as for webhooks. */
const GROUP_MS = 3000;
/** Each question looks back this far, so an item saved a moment late is not missed. */
const OVERLAP_MS = 60000;

/**
 * #179: tells once about each new item. `poll` runs whenever the app refreshes; what was there
 * before the first poll is never told, and an item answered within the wait is dropped.
 */
export function createNotifier({
  load,
  show,
  wait = (ms) => new Promise((done) => setTimeout(done, ms)),
}: {
  load: (since: string | null) => Promise<Answer>;
  show: (items: NotificationItem[]) => void;
  wait?: (ms: number) => Promise<unknown>;
}) {
  let start = '';
  let since = '';
  let busy = false;
  let stopped = false;
  const seen = new Set<string>();
  const unseen = (items: NotificationItem[]) =>
    items.filter((x) => !seen.has(`${x.event}:${x.id}`));

  async function round() {
    if (!start) {
      start = since = (await load(null)).now;
      return;
    }
    let answer = await load(since);
    if (unseen(answer.items).length) {
      await wait(GROUP_MS);
      if (stopped) return;
      answer = await load(since);
      const fresh = unseen(answer.items);
      for (const x of fresh) seen.add(`${x.event}:${x.id}`);
      if (fresh.length && !stopped) show(fresh);
    }
    const back = new Date(Date.parse(answer.now) - OVERLAP_MS).toISOString();
    since = back > start ? back : start;
  }
  return {
    async poll() {
      if (busy || stopped) return;
      busy = true;
      // A failed question is asked again on the next refresh, from the same moment.
      await round().catch(() => {});
      busy = false;
    },
    stop() {
      stopped = true;
    },
  };
}

export type BrowserSupport = 'unsupported' | NotificationPermission;

/** What this browser allows; `unsupported` also covers a page that is not on https or localhost. */
export const browserSupport = (): BrowserSupport =>
  typeof Notification === 'undefined' || !navigator.locks ? 'unsupported' : Notification.permission;
