/**
 * Calls `start` while `el` is on screen in a visible tab, `stop` when the tab is hidden or `el` is
 * scrolled away or covered. Returns the cleanup.
 */
export function whileShown(el: Element, start: () => void, stop: () => void) {
  let onScreen = true;
  const check = () => (onScreen && document.visibilityState === 'visible' ? start() : stop());
  const viewer = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    check();
  });
  viewer.observe(el);
  document.addEventListener('visibilitychange', check);
  check();
  return () => {
    viewer.disconnect();
    document.removeEventListener('visibilitychange', check);
  };
}
