import { useState } from 'react';

export type Lighting = 'day' | 'night';
export type LightsMode = 'auto' | Lighting;

const KEY = 'am-office-lights';
const formatters = new Map<string, Intl.DateTimeFormat>();

function hourIn(timeZone: string | undefined, now: number): number {
  const key = timeZone ?? '';
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' });
    formatters.set(key, f);
  }
  return Number(f.format(now));
}

/**
 * Day from 07:00 to 19:00 on the visitor's own clock (the browser's time zone), night otherwise;
 * Day and Night override it. `timeZone` is an IANA name; tests set it, the app leaves it out.
 */
export function lightingAt(mode: LightsMode, now: number, timeZone?: string): Lighting {
  if (mode !== 'auto') return mode;
  const hour = hourIn(timeZone, now);
  return hour >= 7 && hour < 19 ? 'day' : 'night';
}

/** "Auto / Day / Night" on the Office screen; a per-browser choice, Auto by default. */
export function useLightsMode() {
  // The shell renders screens only after sign-in on the client, so localStorage is available here.
  const [mode, setMode] = useState<LightsMode>(() => {
    const saved = localStorage.getItem(KEY);
    return saved === 'day' || saved === 'night' ? saved : 'auto';
  });
  const update = (next: LightsMode) => {
    setMode(next);
    localStorage.setItem(KEY, next);
  };
  return [mode, update] as const;
}
