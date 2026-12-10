import type { Animation } from './tween';

type Lane = { playing?: Animation; pending: (() => Animation)[] };

/**
 * One lane per agent: effects play in order. A lane with more than `limit` waiting effects
 * collapses to the latest one, so a burst of events never piles up work.
 */
export function createAnimationQueue(limit = 5) {
  const lanes = new Map<string, Lane>();
  return {
    push(key: string, start: () => Animation) {
      const lane = lanes.get(key) ?? { pending: [] };
      lanes.set(key, lane);
      lane.pending.push(start);
      if (lane.pending.length <= limit) return;
      lane.playing?.finish();
      lane.pending = [start];
    },
    update(dt: number) {
      for (const [key, lane] of lanes) {
        if (!lane.playing || lane.playing.done) lane.playing = lane.pending.shift()?.();
        if (lane.playing) lane.playing.update(dt);
        else lanes.delete(key);
      }
    },
    /** True while an effect plays or waits its turn. */
    playing: () => lanes.size > 0,
    clear() {
      for (const lane of lanes.values()) lane.playing?.finish();
      lanes.clear();
    },
  };
}
