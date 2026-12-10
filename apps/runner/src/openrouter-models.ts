import { z } from 'zod';
import { safeJson } from './tracker-http.js';

const CACHE_MS = 60 * 60 * 1000;
const modelsSchema = z.object({
  data: z.array(z.object({ id: z.string(), supported_parameters: z.array(z.string()).nullish() })),
});

/**
 * Which models take `reasoning` (GET /api/v1/models `supported_parameters`), cached per base URL
 * for an hour. A failed lookup counts as unsupported and is not cached, so effort is omitted
 * rather than sent to a model that may reject it.
 */
export function createReasoningLookup(request: typeof fetch) {
  const cache = new Map<string, { at: number; models: Set<string> }>();
  return async function supportsReasoning(
    target: { base: string; key: string },
    model: string,
    signal: AbortSignal,
  ) {
    let hit = cache.get(target.base);
    if (!hit || Date.now() - hit.at > CACHE_MS) {
      try {
        const res = await request(`${target.base}/v1/models`, {
          headers: { Authorization: `Bearer ${target.key}` },
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        const parsed = modelsSchema.safeParse(safeJson(await res.text()));
        if (!res.ok || !parsed.success) return false;
        const models = parsed.data.data
          .filter((m) => m.supported_parameters?.includes('reasoning'))
          .map((m) => m.id);
        hit = { at: Date.now(), models: new Set(models) };
        cache.set(target.base, hit);
      } catch {
        if (signal.aborted) throw new Error('Cancelled');
        return false;
      }
    }
    return hit.models.has(model);
  };
}
