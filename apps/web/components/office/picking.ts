import * as THREE from 'three';

/** Click (not drag) on a desk selects its agent; the cursor shows what is clickable. Returns a detach. */
export function attachPicking(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  targets: THREE.Object3D[],
  onSelect: (agentId: string) => void,
) {
  const ray = new THREE.Raycaster();
  let downAt: [number, number] | null = null;
  const pick = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects(targets)[0]?.object.userData.agentId as string | undefined;
  };
  const onDown = (e: PointerEvent) => (downAt = [e.clientX, e.clientY]);
  const onUp = (e: PointerEvent) => {
    // A drag orbits the camera; only a click selects.
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
    const id = pick(e);
    if (id) onSelect(id);
  };
  const onMove = (e: PointerEvent) => (canvas.style.cursor = pick(e) ? 'pointer' : 'grab');
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointermove', onMove);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointermove', onMove);
  };
}
