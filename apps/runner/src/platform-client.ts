// HTTP side of the platform MCP server (#47): one POST per tool call to the run's platform route.
import { PLATFORM_TOKEN_HEADER } from '@crewfloor/shared';

const POLL_MS = 3000;

export type PlatformEnv = { api: string; runId: string; runToken: string };

export class PlatformError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function platformCaller(env: PlatformEnv, request: typeof fetch) {
  return async (tool: string, body: Record<string, unknown> = {}) => {
    const res = await request(`${env.api}/api/v1/runner/runs/${env.runId}/platform/${tool}`, {
      method: 'POST',
      headers: {
        [PLATFORM_TOKEN_HEADER]: env.runToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
    if (!res.ok)
      throw new PlatformError(
        String(json?.error ?? `Crewfloor answered ${res.status}`),
        res.status,
      );
    return json ?? {};
  };
}
export type Call = ReturnType<typeof platformCaller>;

/**
 * Repeats an idempotent call (same caller-chosen id) until `decided`; a transport failure or 5xx is
 * retried with the same id, a 4xx (such as 403 once the run has ended) stops.
 */
export async function untilDecided(
  call: () => Promise<Record<string, unknown>>,
  decided: (reply: Record<string, unknown>) => boolean,
  wait: (ms: number) => Promise<unknown>,
) {
  for (;;) {
    const reply = await call().catch((e: unknown) => {
      if (e instanceof PlatformError && e.status < 500) throw e;
      return undefined;
    });
    if (reply && decided(reply)) return reply;
    await wait(POLL_MS);
  }
}
