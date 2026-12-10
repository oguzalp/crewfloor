export type FrameStats = { fps: number; median: number; p95: number };

/** Median and 95th-percentile frame time (ms) and the fps the median gives; null without samples. */
export function frameStats(frameMs: number[]): FrameStats | null {
  if (!frameMs.length) return null;
  const sorted = [...frameMs].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
  const median = at(0.5);
  return { fps: 1000 / median, median, p95: at(0.95) };
}

/** The last `size` frame times (ms) and their stats with the renderer's draw calls. */
export function createFrameLog(size = 240) {
  const frameMs: number[] = [];
  return {
    add(ms: number) {
      frameMs.push(ms);
      if (frameMs.length > size) frameMs.shift();
    },
    stats(calls: number) {
      const shown = frameStats(frameMs);
      return shown && { ...shown, calls };
    },
  };
}

/** What the scene knows at a frame; anything true means draw it. */
export type FrameNeeds = {
  /** Model, theme, resize, camera button or lights changed since the last draw. */
  dirty: boolean;
  /** The camera moved (a drag or its damping). */
  moved: boolean;
  /** A figure that moves on its own: working, tool, waiting, budget, done or a subagent. */
  animating: boolean;
  /** An effect or a light blend is running. */
  playing: boolean;
  reduced: boolean;
};

/** Draw only when something changed or moves; reduced motion draws still poses on change only. */
export const needsFrame = ({ dirty, moved, animating, playing, reduced }: FrameNeeds) =>
  dirty || moved || (!reduced && (animating || playing));
