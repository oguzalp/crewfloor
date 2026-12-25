'use client';
import { useState, useSyncExternalStore } from 'react';
import { roleRank } from '@crewfloor/shared';
import { PanelHeading } from '../shell/common';
import { browserSupport, type BrowserSupport } from '../shell/lib/notifier';
import { setNotifyPrefs, useNotifyPrefs } from '../shell/lib/notify-prefs';
import { Switch } from '../ui/switch';
import { NotificationEvents } from './notification-events';
import { NotificationWebhooks } from './notification-webhooks';
import { useAuthUser } from './use-auth-user';

const problems: Partial<Record<BrowserSupport, string>> = {
  unsupported:
    'This browser cannot show notifications here. They need https:// or localhost, and a phone browser often has none: use an ntfy webhook for your phone.',
  denied:
    "This browser blocks notifications from Crewfloor. Allow them in the browser's site settings, then turn this on.",
};

/** Settings → Notifications (#179): this browser for everyone, webhooks for admins. */
export function NotificationsPanel() {
  const role = useAuthUser()?.role;
  return (
    <>
      <BrowserNotifications />
      {role && roleRank(role) >= roleRank('admin') && <NotificationWebhooks />}
    </>
  );
}

function BrowserNotifications() {
  const prefs = useNotifyPrefs();
  const allowed = useSyncExternalStore(
    () => () => {},
    browserSupport,
    () => 'default' as const,
  );
  const [problem, setProblem] = useState<BrowserSupport | null>(null);
  const on = prefs.on && allowed === 'granted';
  const turnOn = async () => {
    const answer = allowed === 'unsupported' ? allowed : await Notification.requestPermission();
    if (answer !== 'granted') return setProblem(answer);
    try {
      new Notification('Notifications are on', { body: 'Crewfloor tells you here.' });
    } catch {
      // Chrome on Android has the API but refuses to use it from a page.
      return setProblem('unsupported');
    }
    setProblem(null);
    setNotifyPrefs({ on: true });
  };
  const text = problems[problem ?? allowed];
  return (
    <section className="panel">
      <PanelHeading
        title="This browser"
        right={
          <Switch
            aria-label="Notifications in this browser"
            checked={on}
            onChange={(next) => (next ? void turnOn() : setNotifyPrefs({ on: false }))}
          />
        }
      />
      <div className="flex flex-col gap-3 px-3 pb-3">
        <p className="text-sm text-muted">
          System notifications while Crewfloor is open in a tab, also in the background.
        </p>
        {!on && text && (
          <p className="error-text" role="alert">
            {text}
          </p>
        )}
        {on && (
          <NotificationEvents
            legend="Tell me about"
            value={prefs.events}
            onChange={(events) => setNotifyPrefs({ events })}
          />
        )}
      </div>
    </section>
  );
}
