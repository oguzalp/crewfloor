/**
 * Width math for panels with a resize handle: drawers and the side panel on the right (#130),
 * the run list on the left. Pure, so it is unit tested without a browser.
 */
export type WidthBounds = { min: number; max: number };

/** The edge of the panel that the handle sits on: a panel on the right has it on its left. */
export type HandleEdge = 'left' | 'right';

/** Keyboard step for the resize handle's arrow keys, in px. */
export const RESIZE_STEP = 32;

export function clampWidth(width: number, { min, max }: WidthBounds) {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, max)));
}

/** Width of a panel whose handle follows the pointer while the opposite edge, `fixedX`, stays put. */
export function widthFromPointer(
  fixedX: number,
  pointerX: number,
  bounds: WidthBounds,
  edge: HandleEdge = 'left',
) {
  return clampWidth(edge === 'left' ? fixedX - pointerX : pointerX - fixedX, bounds);
}

/**
 * Width after a key press on the handle, or null when the key does nothing.
 * The arrow that points away from the panel widens it, the other one narrows it.
 */
export function widthFromKey(
  key: string,
  width: number,
  bounds: WidthBounds,
  edge: HandleEdge = 'left',
) {
  const [wider, narrower] =
    edge === 'left' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
  if (key === wider) return clampWidth(width + RESIZE_STEP, bounds);
  if (key === narrower) return clampWidth(width - RESIZE_STEP, bounds);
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

/** Bounds for the run list: the conversation and the side panel keep the rest of the row. */
export const runListBounds = (): WidthBounds => ({ min: 264, max: 480 });
