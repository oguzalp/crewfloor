/**
 * Width math for panels that open from the right edge (#130): drawers and
 * the side panel. Pure, so it is unit tested without a browser.
 */
export type WidthBounds = { min: number; max: number };

/** Keyboard step for the resize handle's arrow keys, in px. */
export const RESIZE_STEP = 32;

export function clampWidth(width: number, { min, max }: WidthBounds) {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, max)));
}

/** Width of a panel whose right edge stays put while its left edge follows the pointer. */
export function widthFromPointer(rightEdge: number, pointerX: number, bounds: WidthBounds) {
  return clampWidth(rightEdge - pointerX, bounds);
}

/**
 * Width after a key press on the handle, or null when the key does nothing.
 * The panel grows to the left, so ArrowLeft widens and ArrowRight narrows.
 */
export function widthFromKey(key: string, width: number, bounds: WidthBounds) {
  if (key === 'ArrowLeft') return clampWidth(width + RESIZE_STEP, bounds);
  if (key === 'ArrowRight') return clampWidth(width - RESIZE_STEP, bounds);
  if (key === 'Home') return bounds.min;
  if (key === 'End') return clampWidth(bounds.max, bounds);
  return null;
}

/** Bounds for a drawer: wide enough for a form, never covering the whole window. */
export function drawerBounds(viewportWidth: number): WidthBounds {
  return { min: 480, max: Math.max(480, Math.round(viewportWidth * 0.92)) };
}

/** Bounds for the side panel: it shares the row with the page, which keeps at least 480px. */
export function sidePanelBounds(viewportWidth: number): WidthBounds {
  return { min: 300, max: Math.max(300, Math.min(640, viewportWidth - 480)) };
}
