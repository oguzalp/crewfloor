// HTTP side of the platform MCP server (#47): one POST per tool call to the run's platform route.
import {
  DELIVERABLE_HEADER,
  PLATFORM_TOKEN_HEADER,
  RUN_IMAGE_HEADER,
  type DeliverableUpload,
  type RunImageUpload,
} from '@crewfloor/shared';

const POLL_MS = 3000;

export type PlatformEnv = {
  api: string;
  runId: string;
  runToken: string;
  /** #159: the run's folder; absent for an agent that works without one. */
  folder?: string;
  /** Where `install_program` puts programs; absent for an agent without a folder. */
  toolsDir?: string;
  /** #159: files that hold the runner's own credentials. */
  privateFiles?: string[];
  /** #191: offer `suggest_note`. */
  suggestNotes?: boolean;
};

export class PlatformError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function post(
  env: PlatformEnv,
  request: typeof fetch,
  tool: string,
  headers: Record<string, string>,
  body: BodyInit,
  timeoutMs: number,
) {
  const res = await request(`${env.api}/api/v1/runner/runs/${env.runId}/platform/${tool}`, {
    method: 'POST',
    headers: { [PLATFORM_TOKEN_HEADER]: env.runToken, ...headers },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  if (!res.ok)
    throw new PlatformError(String(json?.error ?? `Crewfloor answered ${res.status}`), res.status);
  return json ?? {};
}

export function platformCaller(env: PlatformEnv, request: typeof fetch) {
  return (tool: string, body: Record<string, unknown> = {}) =>
    post(env, request, tool, { 'Content-Type': 'application/json' }, JSON.stringify(body), 30_000);
}
export type Call = ReturnType<typeof platformCaller>;

/** #159: the file is the body; its name, title and hash travel in one header. */
export function deliverableUploader(env: PlatformEnv, request: typeof fetch) {
  return (meta: DeliverableUpload, bytes: Uint8Array<ArrayBuffer>) =>
    post(
      env,
      request,
      'add_deliverable',
      {
        'Content-Type': 'application/octet-stream',
        [DELIVERABLE_HEADER]: encodeURIComponent(JSON.stringify(meta)),
      },
      bytes,
      120_000,
    );
}

/** #284: one picture from a tool result; short, because the run waits for it. */
export function runImageUploader(env: PlatformEnv, request: typeof fetch) {
  return (meta: RunImageUpload, bytes: Uint8Array<ArrayBuffer>) =>
    post(
      env,
      request,
      'run_image',
      {
        'Content-Type': 'application/octet-stream',
        [RUN_IMAGE_HEADER]: encodeURIComponent(JSON.stringify(meta)),
      },
      bytes,
      15_000,
    );
}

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
