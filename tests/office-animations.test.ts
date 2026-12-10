import { describe, it, expect } from 'vitest';
// three is a dependency of apps/web only.
import * as THREE from '../apps/web/node_modules/three';
import { createAnimationQueue } from '../apps/web/components/office/animations/queue';
import { tween } from '../apps/web/components/office/animations/tween';
import {
  changesBetween,
  createEventGate,
  effectFor,
} from '../apps/web/components/office/animations/effects';
import { handoff } from '../apps/web/components/office/animations/handoff';
import { failed } from '../apps/web/components/office/animations/failed';
import { done } from '../apps/web/components/office/animations/done';
import { burst } from '../apps/web/components/office/animations/merge';
import { arrive } from '../apps/web/components/office/animations/arrive';
import { teleport } from '../apps/web/components/office/animations/teleport';
import { createEffectPlayer } from '../apps/web/components/office/animations/player';
import type { OfficeAgent, OfficeModel } from '../apps/web/components/office/model';
import type { EventRow } from '../apps/web/components/shell/lib/event-stream';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const event = (id: string, msAgo: number, data: Record<string, unknown> = {}): EventRow => ({
  id,
  runId: null,
  type: 'handoff',
  data: { toAgentId: 'quinn', fromAgentId: 'devon', toStep: 'Review', ...data },
  at: new Date(NOW - msAgo).toISOString(),
});

describe('animation queue', () => {
  const recorder = () => {
    const started: number[] = [];
    const finished: number[] = [];
    const effect = (n: number) => () => {
      started.push(n);
      return tween(
        1,
        () => {},
        () => finished.push(n),
      );
    };
    return { started, finished, effect };
  };

  it('plays one lane in order and lanes side by side', () => {
    const { started, effect } = recorder();
    const queue = createAnimationQueue();
    queue.push('a', effect(1));
    queue.push('a', effect(2));
    queue.push('b', effect(3));
    queue.update(0.5);
    expect(started).toEqual([1, 3]);
    queue.update(0.6);
    queue.update(0.1);
    expect(started).toEqual([1, 3, 2]);
  });

  it('collapses a lane with more than five waiting effects to the latest', () => {
    const { started, finished, effect } = recorder();
    const queue = createAnimationQueue();
    queue.push('a', effect(0));
    queue.update(0.1);
    for (let n = 1; n <= 6; n++) queue.push('a', effect(n));
    // The playing effect jumps to its end state; only the latest waiting one survives.
    expect(finished).toEqual([0]);
    for (let i = 0; i < 30; i++) queue.update(0.5);
    expect(started).toEqual([0, 6]);
  });

  it('a burst of 20 hand-offs plays at most a handful of effects', () => {
    const { started, effect } = recorder();
    const queue = createAnimationQueue();
    for (let n = 1; n <= 20; n++) queue.push('a', effect(n));
    for (let i = 0; i < 100; i++) queue.update(0.5);
    expect(started.length).toBeLessThanOrEqual(6);
    expect(started.at(-1)).toBe(20);
  });
});

const noDesk = () => undefined;

describe('event to effect', () => {
  it('maps a hand-off to a walk keyed by the sender', () => {
    expect(effectFor(event('1', 0), noDesk)).toEqual({
      kind: 'handoff',
      key: 'devon',
      from: 'devon',
      to: 'quinn',
    });
  });

  it('a workflow start has no sender: card only, keyed by the target', () => {
    expect(effectFor(event('1', 0, { fromAgentId: null }), noDesk)).toEqual({
      kind: 'handoff',
      key: 'quinn',
      from: null,
      to: 'quinn',
    });
  });

  it('ignores other events and hand-offs to the merge gate', () => {
    expect(effectFor({ ...event('1', 0), type: 'status' }, noDesk)).toBeNull();
    expect(effectFor(event('1', 0, { toAgentId: null }), noDesk)).toBeNull();
  });

  it("maps a merge artifact to the desk of the run's agent", () => {
    const merged = { ...event('1', 0), type: 'artifact', runId: 'r1', data: { kind: 'merge' } };
    const desks = (runId: string) => (runId === 'r1' ? 'quinn' : undefined);
    expect(effectFor(merged, desks)).toEqual({ kind: 'merge', key: 'quinn', to: 'quinn' });
    expect(effectFor({ ...merged, runId: 'r2' }, desks)).toBeNull();
    expect(effectFor({ ...merged, data: { kind: 'pr' } }, desks)).toBeNull();
  });
});

describe('model change to effect', () => {
  const desk = (id: string, over: Partial<OfficeAgent> = {}) =>
    ({ id, state: 'idle', failedRunId: null, selectable: true, ...over }) as OfficeAgent;
  const office = (...agents: OfficeAgent[]) => ({ agents }) as OfficeModel;

  it('a new agent arrives; the Unassigned desk does not', () => {
    const next = office(desk('devon'), desk('quinn'), desk('unassigned', { selectable: false }));
    expect(changesBetween(office(desk('devon')), next)).toEqual([
      { kind: 'arrive', key: 'quinn', to: 'quinn' },
    ]);
  });

  it('a new failed run plays once; a completed run sways', () => {
    const failing = office(desk('devon', { state: 'error', failedRunId: 'r1' }));
    expect(changesBetween(office(desk('devon')), failing)).toEqual([
      { kind: 'failed', key: 'devon', to: 'devon' },
    ]);
    expect(changesBetween(failing, failing)).toEqual([]);
    const finished = office(desk('devon', { state: 'done' }));
    expect(changesBetween(office(desk('devon', { state: 'working' })), finished)).toEqual([
      { kind: 'done', key: 'devon', to: 'devon' },
    ]);
    expect(changesBetween(finished, finished)).toEqual([]);
  });
});

describe('event gate', () => {
  it('does not replay events older than the scene, and passes each new one once, oldest first', () => {
    const fresh = createEventGate(NOW - 10_000);
    const old = event('old', 60_000);
    expect(fresh([old])).toEqual([]);
    const [a, b] = [event('a', 5_000), event('b', 1_000)];
    // The window is newest first; a reconnect sends the same rows again.
    expect(fresh([b, a, old]).map((e) => e.id)).toEqual(['a', 'b']);
    expect(fresh([b, a, old])).toEqual([]);
  });
});

describe('hand-off effect', () => {
  const setup = () => {
    const world = new THREE.Group();
    const walker = new THREE.Group();
    walker.position.set(0, 0, -0.15);
    const anim = handoff({
      world,
      from: new THREE.Vector3(-10, 0, 5),
      to: new THREE.Vector3(10, 0, 5),
      color: '#2dd4bf',
      walker,
    });
    return { world, walker, anim };
  };

  it('the sender walks toward the target desk and the card flies', () => {
    const { world, walker, anim } = setup();
    expect(world.children).toHaveLength(1);
    anim.update(1);
    expect(walker.position.x).toBeGreaterThan(1);
    expect(anim.done).toBe(false);
  });

  it('finishing jumps to the end state: seated again, no card left (reduced motion, collapse)', () => {
    const { world, walker, anim } = setup();
    anim.update(1);
    anim.finish();
    expect(anim.done).toBe(true);
    expect(world.children).toHaveLength(0);
    expect(walker.position.toArray()).toEqual([0, 0, -0.15]);
  });

  it('ends by itself and leaves nothing behind', () => {
    const { world, walker, anim } = setup();
    for (let i = 0; i < 100 && !anim.done; i++) anim.update(0.1);
    expect(anim.done).toBe(true);
    expect(world.children).toHaveLength(0);
    expect(walker.position.toArray()).toEqual([0, 0, -0.15]);
  });
});

describe('failed, done, merge and arrive effects', () => {
  const run = (anim: { update(dt: number): void; done: boolean }) => {
    for (let i = 0; i < 100 && !anim.done; i++) anim.update(0.1);
  };

  it('failed: monitor flickers red, figure shakes, then both settle back', () => {
    const figure = new THREE.Group();
    figure.position.set(0, 0, -0.15);
    const monitor = new THREE.MeshStandardMaterial({ emissive: '#2dd4bf' });
    const anim = failed({ figure, monitor, red: '#f2616b' });
    anim.update(0.02);
    expect(monitor.emissive.getHexString()).toBe('f2616b');
    expect(figure.position.x).not.toBe(0);
    run(anim);
    expect(figure.position.toArray()).toEqual([0, 0, -0.15]);
    expect(monitor.emissive.getHexString()).toBe('2dd4bf');
  });

  it('done: the figure sways and ends upright', () => {
    const figure = new THREE.Group();
    const anim = done(figure);
    anim.update(0.15);
    expect(figure.rotation.z).not.toBe(0);
    run(anim);
    expect(figure.rotation.z).toBe(0);
  });

  it('merge: a ring and confetti burst, and nothing is left behind', () => {
    const world = new THREE.Group();
    const anim = burst({ world, at: new THREE.Vector3(), ring: '#4ade80', confetti: ['#fff'] });
    expect(world.children).toHaveLength(1);
    anim.update(0.3);
    run(anim);
    expect(world.children).toHaveLength(0);
  });

  it('arrive: the desk grows in with a bounce; finishing jumps to full size', () => {
    const world = new THREE.Group();
    const desk = new THREE.Group();
    const anim = arrive({ world, desk, color: '#60a5fa' });
    anim.update(0.1);
    expect(desk.scale.x).toBeLessThan(1);
    anim.update(0.4);
    expect(desk.scale.x).toBeGreaterThan(1);
    anim.finish();
    expect(desk.scale.x).toBe(1);
    expect(world.children).toHaveLength(0);
  });
});

describe('effect player', () => {
  const agent = (id: string, desk: [number, number], over = {}) => ({
    id,
    desk,
    color: 'var(--dept-qa)',
    state: 'idle',
    failedRunId: null,
    selectable: true,
    runIds: [],
    ...over,
  });
  const office = (...agents: ReturnType<typeof agent>[]) =>
    ({
      zones: [{ id: 'ceo', name: 'CEO Office', color: '', kind: 'ceo', x: 0, z: -7, w: 9, d: 5 }],
      agents,
      guests: [],
      mcpActive: [],
    }) as unknown as OfficeModel;
  const model = office(agent('devon', [-10, 5]), agent('quinn', [10, 5], { runIds: ['r1'] }));
  const stage = (reduced: boolean) => {
    const world = new THREE.Group();
    const canvas = { dataset: {} } as HTMLElement;
    const player = createEffectPlayer({
      world,
      colorOf: () => '#2dd4bf',
      entities: {
        deskOf: () => ({
          root: new THREE.Group(),
          character: { g: new THREE.Group() },
          monitor: new THREE.MeshStandardMaterial(),
        }),
      },
      canvas,
      reduced,
    });
    player.setModel(model);
    // Events arrive after the scene opened.
    const now = (e: EventRow) => ({ ...e, at: new Date().toISOString() });
    return {
      world,
      canvas,
      player,
      newEvent: (id: string) => now(event(id, 0)),
      merged: (id: string) =>
        now({ ...event(id, 0), type: 'artifact', runId: 'r1', data: { kind: 'merge' } }),
    };
  };

  it('starts a hand-off for a new event', () => {
    const { world, canvas, player, newEvent } = stage(false);
    player.play([newEvent('1')]);
    player.update(0.1);
    expect(world.children).toHaveLength(1);
    expect(canvas.dataset.handoffs).toBe('1');
  });

  it('starts a merge burst at the desk of the merged run', () => {
    const { world, canvas, player, merged } = stage(false);
    player.play([merged('m1')]);
    player.update(0.1);
    expect(world.children).toHaveLength(1);
    expect(canvas.dataset.merges).toBe('1');
  });

  it('plays nothing for the first model, then effects for what changes after it', () => {
    const { canvas, player } = stage(false);
    player.update(0.1);
    expect(canvas.dataset).toEqual({});
    player.setModel(
      office(
        agent('devon', [-10, 5], { state: 'error', failedRunId: 'r9' }),
        agent('quinn', [10, 5], { state: 'done' }),
        agent('nova', [0, 5]),
      ),
    );
    player.update(0.1);
    expect(canvas.dataset).toEqual({ failures: '1', completions: '1', arrivals: '1' });
  });

  it('a burst of 20 merges collapses to a handful of effects', () => {
    const { canvas, player, merged } = stage(false);
    player.play(Array.from({ length: 20 }, (_, n) => merged(`m${n}`)));
    for (let i = 0; i < 200; i++) player.update(0.1);
    expect(Number(canvas.dataset.merges)).toBeLessThanOrEqual(6);
  });

  it('reduced motion shows only the end state', () => {
    const { world, canvas, player, newEvent, merged } = stage(true);
    player.play([newEvent('1'), merged('m1')]);
    player.setModel(office(agent('devon', [-10, 5], { state: 'error', failedRunId: 'r9' })));
    player.update(0.1);
    expect(world.children).toHaveLength(0);
    expect(canvas.dataset).toEqual({});
  });
});

describe('team table', () => {
  const desk = (id: string, seat: [number, number] | null) =>
    ({
      id,
      desk: [-10, 5],
      seat,
      state: 'idle',
      failedRunId: null,
      selectable: true,
    }) as OfficeAgent;
  const office = (...agents: OfficeAgent[]) =>
    ({
      zones: [{ id: 'ceo', name: 'CEO Office', color: '', kind: 'ceo', x: 0, z: -7, w: 9, d: 5 }],
      agents,
      guests: [],
      mcpActive: [],
    }) as unknown as OfficeModel;

  it('moving to the table and back to the desk are each an effect', () => {
    const atDesk = office(desk('devon', null));
    const atTable = office(desk('devon', [2.1, -0.5]));
    expect(changesBetween(atDesk, atTable)).toEqual([{ kind: 'table', key: 'devon', to: 'devon' }]);
    expect(changesBetween(atTable, atTable)).toEqual([]);
    expect(changesBetween(atTable, atDesk)).toEqual([{ kind: 'table', key: 'devon', to: 'devon' }]);
  });

  it('teleport fades out, moves, fades in, and ends opaque at the stool', () => {
    const figure = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    figure.add(body);
    const stool = new THREE.Vector3(12.1, 0, -5.5);
    const anim = teleport(figure, stool);
    anim.update(0.2);
    expect(body.material.opacity).toBeLessThan(1);
    // Without a rebuild the opaque shader ignores opacity.
    const fading = body.material.version;
    expect(fading).toBeGreaterThan(0);
    expect(figure.position.equals(stool)).toBe(false);
    anim.update(0.2);
    expect(figure.position.equals(stool)).toBe(true);
    anim.update(1);
    expect(anim.done).toBe(true);
    expect(body.material).toMatchObject({ opacity: 1, transparent: false });
    expect(body.material.version).toBeGreaterThan(fading);
  });

  const stage = (reduced: boolean) => {
    const figure = new THREE.Group();
    figure.position.set(0, 0, -0.15);
    const canvas = { dataset: {} } as HTMLElement;
    const player = createEffectPlayer({
      world: new THREE.Group(),
      colorOf: () => '#2dd4bf',
      entities: { deskOf: () => ({ root: new THREE.Group(), character: { g: figure } }) },
      canvas,
      reduced,
    });
    return { figure, canvas, player };
  };

  it('the first model plays no move (members load at the table); later changes fade', () => {
    const { figure, canvas, player } = stage(false);
    player.setModel(office(desk('devon', [2.1, -0.5])));
    player.update(1);
    expect(canvas.dataset).toEqual({});
    player.setModel(office(desk('devon', null)));
    for (let i = 0; i < 20; i++) player.update(0.1);
    expect(canvas.dataset).toEqual({ tableMoves: '1' });
    expect(figure.position.toArray()).toEqual([0, 0, -0.15]);
  });

  it('reduced motion jumps straight to the stool and back, with no effect', () => {
    const { figure, canvas, player } = stage(true);
    player.setModel(office(desk('devon', null)));
    player.setModel(office(desk('devon', [2.1, -0.5])));
    expect(figure.position.toArray()).toEqual([12.1, 0, -5.5]);
    player.setModel(office(desk('devon', null)));
    expect(figure.position.toArray()).toEqual([0, 0, -0.15]);
    player.update(1);
    expect(canvas.dataset).toEqual({});
  });

  it('a sender at the table walks to the target desk and back to its stool', () => {
    const walker = new THREE.Group();
    walker.position.set(12.1, 0, -5.5);
    const anim = handoff({
      world: new THREE.Group(),
      from: new THREE.Vector3(-10, 0, 5),
      to: new THREE.Vector3(10, 0, 5),
      color: '#2dd4bf',
      walker,
    });
    // Pausing beside the target desk (desk-relative x of 20 - 1.2), whatever the start.
    anim.update(2.6);
    expect(walker.position.x).toBeCloseTo(18.8);
    anim.finish();
    expect(walker.position.toArray()).toEqual([12.1, 0, -5.5]);
  });
});
