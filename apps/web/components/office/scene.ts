import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { EventRow } from '../shell/lib/event-stream';
import { createEffectPlayer } from './animations/player';
import { applyTheme, buildRoom, createThemeMaterials, type Theme } from './build';
import { createEntities, release } from './entities';
import { createFrameLog, needsFrame, type FrameStats } from './frame';
import { createLights } from './lights';
import type { Lighting } from './office-lights';
import type { Zone } from './layout';
import type { OfficeModel } from './model';
import { attachPicking } from './picking';
import { placeLabels } from './place-labels';
import { whileShown } from './while-shown';

export type OfficeScene = {
  update(model: OfficeModel): void;
  /** Animates hand-offs and merges that happened after the scene opened; older events never replay. */
  play(events: EventRow[]): void;
  /** Focuses and zooms on a zone; `null` resets the view. */
  focus(zone: Zone | null): void;
  zoom(factor: number): void;
  /** Day or night lights; the first call and reduced motion switch without a blend. */
  setLights(lighting: Lighting): void;
  /** Recent frame times and draw calls, for the `?bench=60` overlay. */
  stats(): (FrameStats & { calls: number }) | null;
  dispose(): void;
};

const HOME = new THREE.Vector3(11, 25, 26);
const HOME_TARGET = new THREE.Vector3(-1, 0, -0.3);
const themeOf = (): Theme =>
  document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';

/**
 * The 3D office (ported from the prototype). Throws when WebGL is unavailable. Labels are React
 * elements in `overlay` with `data-anchor`; the scene only positions them each frame.
 */
export function createOfficeScene(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  onSelect: (agentId: string) => void,
): OfficeScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const world = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-25, 25, 25, -25, 0.1, 200);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, {
    enableDamping: !reduced,
    minPolarAngle: 0.55,
    maxPolarAngle: 1.12,
    minZoom: 0.7,
    maxZoom: 3,
    screenSpacePanning: true,
  });
  const lights = createLights(world);
  let lit = false;

  const mats = createThemeMaterials();
  applyTheme(mats, themeOf());
  buildRoom(mats, world);
  const probe = overlay.appendChild(document.createElement('span'));
  probe.hidden = true;
  const colors = new Map<string, string>();
  // Resolves a CSS colour token (`var(--dept-qa)`) to the computed rgb() three.js understands.
  const colorOf = (css: string) => {
    if (!colors.has(css)) {
      probe.style.color = css;
      colors.set(css, getComputedStyle(probe).color);
    }
    return colors.get(css)!;
  };
  const entities = createEntities(world, mats, colorOf);
  let model: OfficeModel | null = null;
  let dirty = true;
  const effects = createEffectPlayer({ world, colorOf, canvas, reduced, entities });

  let frame = 0;
  // Animation time: it only runs while the scene draws, so nothing jumps after an idle gap.
  let t = 0;
  // When the previous frame drew; 0 after a skipped frame or a pause.
  let lastDraw = 0;
  const frames = createFrameLog();
  let labelsStale = false;
  let labelFrame = 0;
  function loop(now = performance.now()) {
    frame = requestAnimationFrame(loop);
    const moved = controls.update();
    const changed = dirty;
    const playing = effects.playing() || lights.blending();
    if (needsFrame({ dirty, moved, animating: entities.animating(), playing, reduced })) {
      dirty = false;
      // Capped so a slow frame does not skip whole effects in one step.
      const dt = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
      if (!reduced) t += dt;
      entities.animate(t);
      effects.update(dt);
      lights.update(dt);
      renderer.render(world, camera);
      if (lastDraw) frames.add(now - lastDraw);
      lastDraw = now;
    } else lastDraw = 0;
    // Labels move only with the camera: every change places them, a moving camera every other frame.
    labelsStale ||= changed || moved;
    if (labelsStale && (changed || !moved || ++labelFrame % 2 === 0)) {
      placeLabels(overlay, camera, entities.anchorOf);
      labelsStale = false;
    }
  }
  const start = () => {
    if (!frame) loop();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    lastDraw = 0;
  };
  controls.addEventListener('change', () => (dirty = true));

  const resize = () => {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return;
    Object.assign(camera, { left: (-14 * w) / h, right: (14 * w) / h, top: 14, bottom: -14 });
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    dirty = true;
  };
  const resizer = new ResizeObserver(resize);
  resizer.observe(canvas);
  const themer = new MutationObserver(() => {
    applyTheme(mats, themeOf());
    colors.clear();
    entities.invalidate();
    if (model) entities.update(model);
    dirty = true;
  });
  themer.observe(document.documentElement, { attributeFilter: ['data-theme'] });

  const detachPicking = attachPicking(canvas, camera, entities.hitTargets, onSelect);

  const view = (position: THREE.Vector3, target: THREE.Vector3, zoom: number) => {
    camera.position.copy(position);
    controls.target.copy(target);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  view(HOME, HOME_TARGET, 1);
  resize();
  const unwatch = whileShown(canvas, start, stop);

  return {
    update(next) {
      model = next;
      entities.update(next);
      effects.setModel(next);
      dirty = true;
    },
    play: (events) => effects.play(events),
    focus(zone) {
      if (!zone) return view(HOME, HOME_TARGET, 1);
      view(
        new THREE.Vector3(zone.x + 12, 25, zone.z + 27),
        new THREE.Vector3(zone.x, 0, zone.z),
        1.8,
      );
    },
    zoom(factor) {
      camera.zoom = Math.min(3, Math.max(0.7, camera.zoom * factor));
      camera.updateProjectionMatrix();
      dirty = true;
    },
    setLights(lighting) {
      lights.set(lighting, reduced || !lit);
      lit = true;
      canvas.dataset.lights = lighting;
      dirty = true;
    },
    stats: () => frames.stats(renderer.info.render.calls),
    dispose() {
      stop();
      effects.clear();
      resizer.disconnect();
      unwatch();
      themer.disconnect();
      detachPicking();
      controls.dispose();
      release(world, new Set());
      renderer.dispose();
      probe.remove();
    },
  };
}
