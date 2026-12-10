import { useEffect, useMemo, useState } from 'react';
import { benchFrame } from './bench';

/**
 * `/office?bench=60`: a scripted fixture replaces the workspace data, advancing one step a second.
 * It lives only in this hook, so it never reaches the API or mixes with real agents.
 */
export function useBench() {
  // The shell renders screens only on the client, so `location` is available here.
  const [bench] = useState(() => new URLSearchParams(location.search).get('bench') === '60');
  const [step, setStep] = useState(() => ({ tick: 0, now: Date.now() }));
  useEffect(() => {
    if (!bench) return;
    const timer = setInterval(
      () => setStep(({ tick }) => ({ tick: tick + 1, now: Date.now() })),
      1000,
    );
    return () => clearInterval(timer);
  }, [bench]);
  const frame = useMemo(() => bench && benchFrame(step.tick, step.now), [bench, step]);
  return frame ? { ...frame, now: step.now } : null;
}
