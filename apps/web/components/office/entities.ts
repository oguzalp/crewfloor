import * as THREE from 'three';
import { buildDesk, makeCharacter, makeGuest, makeRing, seatOffset, skinFor } from './figure';
import type { Character } from './figure';
import { buildZone, type ThemeMaterials } from './build';
import type { OfficeModel } from './model';
import { stateStyle, type OfficeState } from './state';

type Entity = {
  sig: string;
  kind: 'agent' | 'sub' | 'guest';
  root: THREE.Object3D;
  character: Character;
  ring?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  alarm?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  monitor?: THREE.MeshStandardMaterial;
  hit?: THREE.Object3D;
  state: OfficeState;
  phase: number;
  /** Where the HTML label sits, in world units. */
  anchor: THREE.Vector3;
};
// States whose figure moves on its own; any other figure stands still. Guests move too (#281).
const MOVING = new Set<OfficeState>(['working', 'tool', 'waiting', 'budget', 'done']);
const moves = (e: Entity) => e.kind === 'sub' || MOVING.has(e.state);
type Wanted = { key: string; sig: string; build: () => Omit<Entity, 'sig' | 'state'> };

/** Frees geometries and materials under `root`, except the shared theme materials. */
export function release(root: THREE.Object3D, keep: Set<THREE.Material>) {
  root.removeFromParent();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Line)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat() as THREE.Material[]) {
      if (keep.has(m)) continue;
      (m as THREE.MeshBasicMaterial).map?.dispose();
      m.dispose();
    }
  });
}

/**
 * Zones, desks, subagents and guests built from the office model. `update` diffs by key, so a
 * snapshot refresh only touches what changed; `colorOf` resolves CSS colour tokens.
 */
export function createEntities(
  world: THREE.Scene,
  mats: ThemeMaterials,
  colorOf: (css: string) => string,
) {
  const keep = new Set<THREE.Material>(Object.values(mats));
  const entities = new Map<string, Entity>();
  const hitTargets: THREE.Object3D[] = [];
  let zones = new THREE.Group();
  let zoneSig = '';

  function syncZones(model: OfficeModel) {
    const sig = JSON.stringify(model.zones.map((z) => [z.id, z.name, colorOf(z.color)]));
    if (sig === zoneSig) return;
    release(zones, keep);
    zones = new THREE.Group();
    for (const zone of model.zones) zones.add(buildZone(zone, colorOf(zone.color), mats));
    world.add(zones);
    zoneSig = sig;
  }

  function wanted(model: OfficeModel): Wanted[] {
    const items: Wanted[] = [];
    for (const agent of model.agents) {
      const [x, z] = agent.desk;
      const shirt = colorOf(agent.color);
      items.push({
        key: `agent:${agent.id}`,
        sig: `${x},${z},${shirt},${agent.selectable}`,
        build: () => {
          const desk = buildDesk(mats, skinFor(agent.id), shirt);
          desk.root.position.set(x, 0, z);
          // A desk rebuilt during a meeting (theme change) starts with its figure at the table.
          desk.character.g.position.copy(seatOffset(agent));
          if (agent.selectable) {
            desk.hit.userData.agentId = agent.id;
            hitTargets.push(desk.hit);
          }
          const anchor = new THREE.Vector3(x, 1.95, z - 0.15);
          return { kind: 'agent', ...desk, phase: Math.random() * 10, anchor };
        },
      });
      for (const sub of agent.subagents)
        items.push(figureAt(`sub:${sub.id}`, sub.pos, shirt, agent.id));
    }
    for (const guest of model.guests) items.push(figureAt(`guest:${guest.id}`, guest.pos));
    return items;
  }

  function figureAt(key: string, [x, z]: [number, number], shirt?: string, skinId = ''): Wanted {
    return {
      key,
      sig: `${x},${z},${shirt}`,
      build: () => {
        const root = new THREE.Group();
        root.position.set(x, 0, z);
        const character = shirt ? makeCharacter(skinFor(skinId), shirt, 0.58) : makeGuest();
        root.add(character.g);
        if (!shirt)
          return {
            kind: 'guest',
            root,
            character,
            phase: 0,
            anchor: new THREE.Vector3(x, 1.75, z),
          };
        const ring = makeRing(0.38, 0.48, colorOf('var(--status-subagent)'));
        ring.position.y = 0.07;
        root.add(ring);
        return {
          kind: 'sub',
          root,
          character,
          ring,
          phase: 0,
          anchor: new THREE.Vector3(x, 1.45, z),
        };
      },
    };
  }

  function update(model: OfficeModel) {
    syncZones(model);
    const next = wanted(model);
    const keys = new Set(next.map((w) => w.key));
    for (const [key, entity] of entities)
      if (!keys.has(key) || next.find((w) => w.key === key)?.sig !== entity.sig) {
        release(entity.root, keep);
        hitTargets.splice(0, hitTargets.length, ...hitTargets.filter((h) => h !== entity.hit));
        entities.delete(key);
      }
    for (const w of next)
      if (!entities.has(w.key)) {
        const entity = { ...w.build(), sig: w.sig, state: 'idle' as OfficeState };
        world.add(entity.root);
        entities.set(w.key, entity);
      }
    for (const guest of model.guests) {
      const entity = entities.get(`guest:${guest.id}`);
      if (entity) entity.state = guest.state;
    }
    for (const agent of model.agents) {
      const entity = entities.get(`agent:${agent.id}`);
      if (!entity) continue;
      const color = colorOf(stateStyle[agent.state].color);
      entity.state = agent.state;
      entity.ring?.material.color.set(color);
      entity.monitor?.emissive.set(color);
      if (entity.alarm) {
        entity.alarm.visible = !!agent.failedRunId;
        entity.alarm.material.color.set(colorOf('var(--status-stopped)'));
      }
    }
  }

  /** Poses every figure at time `t` seconds (the prototype's tick). */
  function animate(t: number) {
    for (const e of entities.values()) {
      const { body, head, armL, armR, g } = e.character;
      const ph = e.phase + t;
      const busy = e.kind === 'sub' || e.state === 'working' || e.state === 'tool';
      const waving = e.state === 'waiting' || e.state === 'budget';
      body.scale.y = moves(e) ? 1 + Math.sin(ph * 2) * 0.015 : 1;
      head.position.y = 1.55 + (busy ? Math.abs(Math.sin(ph * 7)) * 0.025 : 0);
      armR.rotation.x = waving
        ? -2.6 + Math.sin(ph * 5) * 0.2
        : busy
          ? -1 + Math.sin(ph * 16) * 0.22
          : -0.15;
      armL.rotation.x = busy ? -1 - Math.sin(ph * 16) * 0.22 : -0.15;
      g.rotation.y = e.state === 'done' ? Math.sin(ph * 3) * 0.25 : 0;
      if (e.monitor)
        e.monitor.emissiveIntensity = busy ? 0.55 + Math.sin(ph * 9) * 0.15 : waving ? 0.6 : 0.06;
      if (e.ring && e.kind === 'agent') {
        e.ring.scale.setScalar(busy || waving ? 1 + Math.sin(ph * 4) * 0.08 : 1);
        e.ring.material.opacity = e.state === 'idle' || e.state === 'paused' ? 0.45 : 0.9;
      }
    }
  }

  /** Drops the cached zone build so the next `update` rebuilds it (theme change). */
  const invalidate = () => (zoneSig = '');
  const anchorOf = (key: string) => entities.get(key)?.anchor;
  /** An agent's desk; effects move its parts after `animate` poses them. */
  const deskOf = (agentId: string) => entities.get(`agent:${agentId}`);
  /** True while a figure moves on its own, so the scene keeps drawing. */
  const animating = () => [...entities.values()].some(moves);
  return { update, animate, animating, invalidate, anchorOf, deskOf, hitTargets };
}
