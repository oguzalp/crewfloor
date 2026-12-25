'use client';
import { useSyncExternalStore } from 'react';
import {
  defaultNotificationEvents,
  notificationEvents,
  type NotificationEvent,
} from '@crewfloor/shared';

/** #179: whether this browser shows system notifications, and about what. Kept per browser. */
export type NotifyPrefs = { on: boolean; events: NotificationEvent[] };
const KEY = 'crewfloor-notify';
const DEFAULTS: NotifyPrefs = { on: false, events: defaultNotificationEvents };

export function parseNotifyPrefs(raw: string | null): NotifyPrefs {
  try {
    const saved = JSON.parse(raw || '{}');
    const events = Array.isArray(saved.events)
      ? notificationEvents.filter((e) => saved.events.includes(e))
      : DEFAULTS.events;
    return { on: saved.on === true, events };
  } catch {
    return DEFAULTS;
  }
}

let current: NotifyPrefs | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

function read() {
  if (current) return current;
  try {
    current = parseNotifyPrefs(localStorage.getItem(KEY));
  } catch {
    current = DEFAULTS;
  }
  return current;
}

export function setNotifyPrefs(patch: Partial<NotifyPrefs>) {
  current = { ...read(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage blocked: the change still applies until reload.
  }
  tell();
}

// Another tab may be the one that notifies, so a change there or here reaches every tab.
const onStorage = (e: StorageEvent) => {
  if (e.key !== KEY && e.key !== null) return;
  current = null;
  tell();
};

export function useNotifyPrefs(): NotifyPrefs {
  return useSyncExternalStore(
    (onChange) => {
      if (!listeners.size) window.addEventListener('storage', onStorage);
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
        if (!listeners.size) window.removeEventListener('storage', onStorage);
      };
    },
    read,
    () => DEFAULTS,
  );
}
