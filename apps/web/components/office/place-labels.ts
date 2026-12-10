import * as THREE from 'three';

const projected = new THREE.Vector3();

// Anchors a little past the edge still show: their label sits above them.
const EDGE = 1.1;

/**
 * Moves every `[data-anchor]` label in `overlay` over its anchor with a transform (no layout);
 * labels without an anchor or with one off screen hide and are not moved.
 */
export function placeLabels(
  overlay: HTMLElement,
  camera: THREE.Camera,
  anchorOf: (key: string) => THREE.Vector3 | undefined,
) {
  const [w, h] = [overlay.clientWidth, overlay.clientHeight];
  overlay.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => {
    const anchor = anchorOf(el.dataset.anchor ?? '');
    if (anchor) projected.copy(anchor).project(camera);
    const shown = !!anchor && Math.abs(projected.x) <= EDGE && Math.abs(projected.y) <= EDGE;
    el.style.visibility = shown ? 'visible' : 'hidden';
    if (!shown) return;
    const [x, y] = [((projected.x + 1) / 2) * w, ((1 - projected.y) / 2) * h];
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  });
}
