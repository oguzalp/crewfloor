import { describe, it, expect } from 'vitest';
// three is a dependency of apps/web only.
import * as THREE from '../apps/web/node_modules/three';
import { lightingAt } from '../apps/web/components/office/office-lights';
import { createLights } from '../apps/web/components/office/lights';

describe('day and night on the visitor clock', () => {
  const at = (iso: string, tz: string) => lightingAt('auto', Date.parse(iso), tz);

  it('Europe/Berlin winter (UTC+1): day from 07:00 to 18:59', () => {
    expect(at('2026-12-03T05:59:00Z', 'Europe/Berlin')).toBe('night');
    expect(at('2026-12-03T06:00:00Z', 'Europe/Berlin')).toBe('day');
    expect(at('2026-12-03T17:59:00Z', 'Europe/Berlin')).toBe('day');
    expect(at('2026-12-03T18:00:00Z', 'Europe/Berlin')).toBe('night');
  });

  it('Europe/Berlin summer (UTC+2): day from 07:00 to 18:59', () => {
    expect(at('2026-07-01T04:59:00Z', 'Europe/Berlin')).toBe('night');
    expect(at('2026-07-01T05:00:00Z', 'Europe/Berlin')).toBe('day');
    expect(at('2026-07-01T16:59:00Z', 'Europe/Berlin')).toBe('day');
    expect(at('2026-07-01T17:00:00Z', 'Europe/Berlin')).toBe('night');
  });

  it('America/New_York (UTC-5 in winter)', () => {
    expect(at('2026-12-03T11:59:00Z', 'America/New_York')).toBe('night'); // 06:59
    expect(at('2026-12-03T12:00:00Z', 'America/New_York')).toBe('day'); // 07:00
    expect(at('2026-12-04T00:00:00Z', 'America/New_York')).toBe('night'); // 19:00
  });

  it('Asia/Tokyo (UTC+9)', () => {
    expect(at('2026-12-02T21:59:00Z', 'Asia/Tokyo')).toBe('night'); // 06:59
    expect(at('2026-12-02T22:00:00Z', 'Asia/Tokyo')).toBe('day'); // 07:00
    expect(at('2026-12-03T10:00:00Z', 'Asia/Tokyo')).toBe('night'); // 19:00
  });

  it('follows the browser time zone when none is given', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    const local = Number(
      new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23' }).format(now),
    );
    expect(lightingAt('auto', now)).toBe(local >= 7 && local < 19 ? 'day' : 'night');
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
