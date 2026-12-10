import { describe, it, expect } from 'vitest';
// three is a dependency of apps/web only.
import * as THREE from '../apps/web/node_modules/three';
import { lightingAt } from '../apps/web/components/office/office-lights';
import { createLights } from '../apps/web/components/office/lights';

describe('day and night on the Europe/Berlin clock', () => {
  const at = (iso: string) => lightingAt('auto', Date.parse(iso));

  it('winter (CET, UTC+1): day from 07:00 to 18:59', () => {
    expect(at('2026-12-03T05:59:00Z')).toBe('night'); // 06:59
    expect(at('2026-12-03T06:00:00Z')).toBe('day'); // 07:00
    expect(at('2026-12-03T17:59:00Z')).toBe('day'); // 18:59
    expect(at('2026-12-03T18:00:00Z')).toBe('night'); // 19:00
  });

  it('summer (CEST, UTC+2): day from 07:00 to 18:59', () => {
    expect(at('2026-07-01T04:59:00Z')).toBe('night'); // 06:59
    expect(at('2026-07-01T05:00:00Z')).toBe('day'); // 07:00
    expect(at('2026-07-01T16:59:00Z')).toBe('day'); // 18:59
    expect(at('2026-07-01T17:00:00Z')).toBe('night'); // 19:00
  });

  it('Day and Night override the clock', () => {
    const noon = Date.parse('2026-12-03T11:00:00Z');
    const midnight = Date.parse('2026-12-03T23:00:00Z');
    expect(lightingAt('night', noon)).toBe('night');
    expect(lightingAt('day', midnight)).toBe('day');
  });
});

describe('office lights', () => {
  const sunOf = (world: THREE.Group) =>
    world.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight;

  it('switches at once when asked (first paint, reduced motion)', () => {
    const world = new THREE.Group();
    const lights = createLights(world);
    lights.set('night', true);
    expect(sunOf(world).intensity).toBeCloseTo(0.35);
  });

  it('otherwise blends over a short time', () => {
    const world = new THREE.Group();
    const lights = createLights(world);
    lights.set('day', true);
    lights.set('night', false);
    lights.update(0.5);
    const mid = sunOf(world).intensity;
    expect(mid).toBeLessThan(1.6);
    expect(mid).toBeGreaterThan(0.35);
    for (let i = 0; i < 20; i++) lights.update(0.1);
    expect(sunOf(world).intensity).toBeCloseTo(0.35);
  });
});
