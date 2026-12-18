import { useEffect } from 'react';

/** #129: the diagram's "Edit step" opens the editor scrolled to that step (0-based). */
export function useFocusStep(index: number | undefined) {
  useEffect(() => {
    if (index === undefined) return;
    // The drawer animates in; wait a frame for its content.
    const frame = requestAnimationFrame(() => {
      const group = document.querySelectorAll<HTMLElement>('[data-testid="workflow-step"]')[index];
      group?.scrollIntoView({ block: 'start' });
      group?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [index]);
}
