import * as THREE from 'three';
import { tween, type Animation } from './animations/tween';
import type { Lighting } from './office-lights';

const looks: Record<
  Lighting,
  { sky: string; ground: string; fill: number; sun: string; sunlight: number }
> = {
  day: { sky: '#ffffff', ground: '#445566', fill: 1.15, sun: '#ffffff', sunlight: 1.6 },
  night: { sky: '#7a8fc4', ground: '#1b2233', fill: 0.5, sun: '#9fb4ff', sunlight: 0.35 },
};
const BLEND_S = 1.5;

/** The office lights: a sky fill and a shadow-casting sun, set for day or night. */
export function createLights(world: THREE.Object3D) {
  const fill = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  sun.position.set(12, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -22,
    right: 22,
    top: 18,
    bottom: -18,
    near: 1,
    far: 70,
  });
  sun.shadow.bias = -0.0004;
  world.add(fill, sun);

  let shown: Lighting | null = null;
  let blend: Animation | undefined;
  return {
    /** Changes the lights; `instant` (first paint, reduced motion) skips the blend. */
    set(next: Lighting, instant: boolean) {
      if (next === shown) return;
      shown = next;
      blend?.finish();
      // Blends from whatever shows now, so a switch half-way through a blend does not jump.
      const from = [fill.color.clone(), fill.groundColor.clone(), sun.color.clone()];
      const [fillFrom, sunFrom] = [fill.intensity, sun.intensity];
      const look = looks[next];
      const apply = (p: number) => {
        fill.color.lerpColors(from[0], new THREE.Color(look.sky), p);
        fill.groundColor.lerpColors(from[1], new THREE.Color(look.ground), p);
        sun.color.lerpColors(from[2], new THREE.Color(look.sun), p);
        fill.intensity = THREE.MathUtils.lerp(fillFrom, look.fill, p);
        sun.intensity = THREE.MathUtils.lerp(sunFrom, look.sunlight, p);
      };
      blend = tween(
        instant ? 0 : BLEND_S,
        (t) => apply(t / BLEND_S),
        () => apply(1),
      );
      if (instant) blend.finish();
    },
    update: (dt: number) => blend?.update(dt),
    blending: () => !!blend && !blend.done,
  };
}
