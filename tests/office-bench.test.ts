import { describe, it, expect } from 'vitest';
// three is a dependency of apps/web only.
import * as THREE from '../apps/web/node_modules/three';
import { createAnimationQueue } from '../apps/web/components/office/animations/queue';
import { tween } from '../apps/web/components/office/animations/tween';
import { createLights } from '../apps/web/components/office/lights';
import { BENCH, benchFrame } from '../apps/web/components/office/bench';
import { frameStats, needsFrame } from '../apps/web/components/office/frame';
import { officeModel } from '../apps/web/components/office/model';

const NOW = Date.parse('2026-12-03T12:00:00Z');

describe('bench fixture', () => {
  const { snapshot, events } = benchFrame(7, NOW);

  it('has 60 agents, 8 departments and 10 guests', () => {
    expect(snapshot.agents).toHaveLength(BENCH.agents);
    expect(snapshot.departments).toHaveLength(BENCH.departments);
    expect(snapshot.sessions.filter((s) => !s.managed)).toHaveLength(BENCH.guests);
  });

  it('scripts a storm: every working state, subagents, hand-offs and merges', () => {
    const statuses = new Set(snapshot.runs.map((r) => r.status));
    expect([...statuses].sort()).toEqual(['completed', 'failed', 'running', 'waiting_approval']);
    expect(snapshot.approvals.some((a) => a.request.kind === 'budget')).toBe(true);
    expect(snapshot.sessions.some((s) => s.managed && s.parentId)).toBe(true);
    const types = events.map((e) => e.type);
    expect(types).toContain('handoff');
    expect(types).toContain('artifact');
    expect(types).toContain('tool');
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it('feeds the office model and changes from one step to the next', () => {
    const model = officeModel({ snapshot, events, now: NOW, showGuests: true });
    expect(new Set(model.agents.map((a) => a.state)).size).toBeGreaterThan(3);
    const next = officeModel({ ...benchFrame(8, NOW + 1000), now: NOW + 1000, showGuests: true });
    expect(next.agents.map((a) => a.state)).not.toEqual(model.agents.map((a) => a.state));
  });

  it('is the same for the same step', () => {
    expect(benchFrame(3, NOW)).toEqual(benchFrame(3, NOW));
  });
});

describe('frameStats', () => {
  it('has no numbers without frames', () => {
    expect(frameStats([])).toBeNull();
  });

  it('gives the median, p95 and the fps of the median', () => {
    const frames = [...Array(95).fill(16), 30, 30, 30, 30, 40];
    expect(frameStats(frames)).toEqual({ fps: 62.5, median: 16, p95: 16 });
    expect(frameStats([...frames, 40])!.p95).toBe(30);
    expect(frameStats([20])).toEqual({ fps: 50, median: 20, p95: 20 });
  });
});

describe('needsFrame', () => {
  const still = { dirty: false, moved: false, animating: false, playing: false, reduced: false };

  it('skips drawing a still office', () => {
    expect(needsFrame(still)).toBe(false);
  });

  it('draws on a change, a camera move, a moving figure or a running effect', () => {
    for (const key of ['dirty', 'moved', 'animating', 'playing'] as const)
      expect(needsFrame({ ...still, [key]: true })).toBe(true);
  });

  it('draws only changes under reduced motion', () => {
    const reduced = { ...still, reduced: true, animating: true, playing: true };
    expect(needsFrame(reduced)).toBe(false);
    expect(needsFrame({ ...reduced, dirty: true })).toBe(true);
    expect(needsFrame({ ...reduced, moved: true })).toBe(true);
  });
});

describe('what keeps the office drawing', () => {
  it('a queued effect plays until its lane empties', () => {
    const queue = createAnimationQueue();
    expect(queue.playing()).toBe(false);
    queue.push('a', () =>
      tween(
        1,
        () => {},
        () => {},
      ),
    );
    expect(queue.playing()).toBe(true);
    queue.update(1);
    queue.update(0);
    expect(queue.playing()).toBe(false);
  });

  it('a light blend runs until it ends; an instant switch never does', () => {
    const lights = createLights(new THREE.Scene());
    lights.set('day', true);
    expect(lights.blending()).toBe(false);
    lights.set('night', false);
    expect(lights.blending()).toBe(true);
    lights.update(2);
    expect(lights.blending()).toBe(false);
  });
});
