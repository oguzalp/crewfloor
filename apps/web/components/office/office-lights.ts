import { useState } from 'react';
import { BUDGET_TIME_ZONE } from '@crewfloor/shared';

export type Lighting = 'day' | 'night';
export type LightsMode = 'auto' | Lighting;

const KEY = 'am-office-lights';
const hourIn = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUDGET_TIME_ZONE,
  hour: 'numeric',
  hourCycle: 'h23',
});

/** Day from 07:00 to 19:00 Europe/Berlin (the budget clock), night otherwise; Day and Night override it. */
export function lightingAt(mode: LightsMode, now: number): Lighting {
  if (mode !== 'auto') return mode;
  const hour = Number(hourIn.format(now));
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
