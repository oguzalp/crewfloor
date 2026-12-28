'use client';
import { useRef, useState } from 'react';
import { setSavedWidth, useShellPrefs } from '../shell/lib/shell-prefs';
import { widthFromKey, widthFromPointer, type HandleEdge, type WidthBounds } from './resize-width';

/** The handle sits directly inside the panel it resizes. */
const panelOf = (e: React.SyntheticEvent<HTMLElement>) => e.currentTarget.parentElement;

/** The width saved for `key` (#130), or undefined when the default width applies. */
export function useSavedWidth(key: string | undefined) {
  const { widths } = useShellPrefs();
  return key ? widths[key] : undefined;
}

/**
 * Drag handle on the edge of a panel (#130): its left edge, or the right one for a panel on the left.
 * Dragging resizes its parent panel live and saves the width under `resizeKey` on
 * release. Arrow keys resize by a step; double-click or Enter resets to the
 * default width.
 */
export function ResizeHandle({
  resizeKey,
  label,
  bounds,
  edge = 'left',
}: {
  resizeKey: string;
  label: string;
  bounds: () => WidthBounds;
  edge?: HandleEdge;
}) {
  const saved = useSavedWidth(resizeKey);
  const [dragging, setDragging] = useState(false);
  const live = useRef<number | null>(null);

  const move = (e: React.PointerEvent<HTMLElement>) => {
    const el = panelOf(e);
    if (!dragging || !el) return;
    const box = el.getBoundingClientRect();
    const fixedX = edge === 'left' ? box.right : box.left;
    const width = widthFromPointer(fixedX, e.clientX, bounds(), edge);
    live.current = width;
    el.style.width = `${width}px`;
  };
  const end = () => {
    if (!dragging) return;
    setDragging(false);
    if (live.current !== null) setSavedWidth(resizeKey, live.current);
    live.current = null;
  };
  const reset = (e: React.SyntheticEvent<HTMLElement>) => {
    panelOf(e)?.style.removeProperty('width');
    setSavedWidth(resizeKey, null);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={saved}
      aria-valuemin={bounds().min}
      tabIndex={0}
      className="resize-handle"
      data-edge={edge}
      data-dragging={dragging || undefined}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const el = panelOf(e);
        if (e.key === 'Enter') return reset(e);
        const width = widthFromKey(e.key, el?.getBoundingClientRect().width ?? 0, bounds(), edge);
        if (width === null || !el) return;
        e.preventDefault();
        el.style.width = `${width}px`;
        setSavedWidth(resizeKey, width);
      }}
    />
  );
}
