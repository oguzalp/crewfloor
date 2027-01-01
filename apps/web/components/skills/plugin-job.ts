import type { PluginJob, PluginResult } from '@crewfloor/shared';
import type { request as apiRequest } from '../../lib/api';

const pollMs = 700;
type ResultOf<Op extends PluginJob['op']> =
  Extract<PluginResult, { op: Op }> extends never
    ? Extract<PluginResult, { report: unknown }>
    : Extract<PluginResult, { op: Op }>;

/** Asks the runner for one plugin step and waits for its outcome; throws the reason it failed. */
export async function pluginJob<Job extends PluginJob>(
  request: typeof apiRequest,
  job: Job,
  signal?: AbortSignal,
): Promise<ResultOf<Job['op']>> {
  const { id } = await request('/host-plugins/jobs', job, 'POST', { signal });
  for (;;) {
    const { status, result, error } = await request(`/host-plugins/jobs/${id}`, undefined, 'GET', {
      signal,
    });
    if (status === 'done') return result;
    if (status === 'failed') throw new Error(error);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    signal?.throwIfAborted();
  }
}
