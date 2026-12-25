'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { notificationMessage, type NotificationItem } from '@crewfloor/shared';
import { browserSupport, createNotifier } from './lib/notifier';
import { useNotifyPrefs } from './lib/notify-prefs';
import { useOpenApprovals } from './side-panel';
import { useWorkspace } from './workspace';

/** #179: shows system notifications, from one tab only, and opens Approvals for their links. */
export function Notifier() {
  const { snapshot, request } = useWorkspace();
  const { on, events } = useNotifyPrefs();
  const wanted = on ? events.join(',') : '';
  const router = useRouter();
  const pathname = usePathname();
  const openApprovals = useOpenApprovals();
  const notifier = useRef<ReturnType<typeof createNotifier> | null>(null);
  const open = useRef((_path: string) => {});
  useEffect(() => {
    open.current = (path) => {
      window.focus();
      router.push(path);
      if (path.includes('approvals=1')) openApprovals();
    };
  });

  // A link from Slack or a phone: `?approvals=1` opens the panel once.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('approvals')) return;
    openApprovals();
    url.searchParams.delete('approvals');
    window.history.replaceState(window.history.state, '', url);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page, not per render
  }, [pathname]);

  useEffect(() => {
    if (!wanted || browserSupport() !== 'granted') return;
    const show = (items: NotificationItem[]) => {
      const { title, lines, path } = notificationMessage(items);
      const shown = new Notification(title, {
        body: lines.join('\n'),
        tag: `${items[0]!.event}:${items[0]!.id}`,
        icon: '/icon.svg',
      });
      shown.onclick = () => {
        shown.close();
        open.current(path);
      };
    };
    const load = (since: string | null) =>
      request(`/notification-items?events=${wanted}${since ? `&since=${since}` : ''}`);
    const ended = new AbortController();
    // Whichever tab holds the lock notifies; when it closes, the next one takes over.
    navigator.locks
      .request('crewfloor-notifications', { signal: ended.signal }, () => {
        const mine = (notifier.current = createNotifier({ load, show }));
        void mine.poll();
        return new Promise<void>((release) =>
          ended.signal.addEventListener('abort', () => {
            mine.stop();
            if (notifier.current === mine) notifier.current = null;
            release();
          }),
        );
      })
      .catch(() => {});
    return () => ended.abort();
  }, [wanted, request]);

  // The snapshot changes with every live event and at least every few seconds.
  useEffect(() => void notifier.current?.poll(), [snapshot]);
  return null;
}
