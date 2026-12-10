/**
 * Which runs this runner is executing. Separate from index.ts (a top-level script) so the cancel
 * decision can be tested.
 */
export function createRunRegistry() {
  const active = new Map<string, AbortController>();
  const cancelled = new Set<string>();
  // Launch commands picked up but not yet started; a cancel for them must wait, not orphan them.
  const launching = new Set<string>();
  return {
    /** Synchronous, before the first await of a launch, so a cancel in the same batch sees it. */
    claim(runId: string) {
      launching.add(runId);
    },
    /** Aborted at once when a cancel arrived between claim and start. */
    start(runId: string) {
      const controller = new AbortController();
      active.set(runId, controller);
      if (cancelled.has(runId)) controller.abort();
      return controller;
    },
    get: (runId: string) => active.get(runId),
    finish(runId: string) {
      active.delete(runId);
      cancelled.delete(runId);
    },
    release(runId: string) {
      launching.delete(runId);
      if (!active.has(runId)) cancelled.delete(runId);
    },
    cancel(runId: string): 'aborted' | 'deferred' | 'orphan' {
      const controller = active.get(runId);
      if (controller) {
        controller.abort();
        return 'aborted';
      }
      if (!launching.has(runId)) return 'orphan';
      cancelled.add(runId);
      return 'deferred';
    },
    size: () => active.size,
    ids: () => [...active.keys()],
    abortAll() {
      for (const controller of active.values()) controller.abort();
    },
  };
}
export type RunRegistry = ReturnType<typeof createRunRegistry>;
