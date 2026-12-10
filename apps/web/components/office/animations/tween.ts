/** One running effect; the scene calls `update` every frame until `done`. */
export type Animation = {
  update(dt: number): void;
  /** Jumps to the end state (reduced motion, a collapsed queue, unmount). */
  finish(): void;
  readonly done: boolean;
};

/** Calls `step` with the elapsed seconds for `duration` seconds, then `end` exactly once. */
export function tween(duration: number, step: (t: number) => void, end: () => void): Animation {
  let t = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    end();
  };
  return {
    get done() {
      return done;
    },
    update(dt) {
      if (done) return;
      t = Math.min(duration, t + dt);
      step(t);
      if (t >= duration) finish();
    },
    finish,
  };
}

/** Progress 0..1 of a phase that starts at `start` and lasts `length` seconds. */
export const phase = (t: number, start: number, length: number) =>
  Math.min(1, Math.max(0, (t - start) / length));

export const easeInOut = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

/** Overshoots a little past 1 and settles back: a bounce. */
export const easeOutBack = (p: number) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;
