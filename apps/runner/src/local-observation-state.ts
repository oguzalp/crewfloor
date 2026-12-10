import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  captureLevelSchema,
  localProviders,
  type CaptureLevel,
  type LocalProvider,
} from '@crewfloor/shared';
import { runnerConfig } from './config.js';

/*
 * `local-observation.json` keeps its original shape, `{ claude: true, ... }`, which the hook helper
 * and older runners read. Capture levels sit next to it under `capture`; a missing entry means
 * `status`, so existing installs keep today's behaviour.
 */
type StateFile = Partial<Record<LocalProvider, boolean>> & {
  capture?: Partial<Record<LocalProvider, CaptureLevel>>;
};
const stateFile = () => path.join(runnerConfig.state, 'local-observation.json');

async function readStateFile(): Promise<Record<string, unknown>> {
  try {
    const value = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
    return {};
  }
}

function parseState(raw: Record<string, unknown>) {
  const enabled: Partial<Record<LocalProvider, boolean>> = {};
  const capture: Partial<Record<LocalProvider, CaptureLevel>> = {};
  const levels = (raw.capture ?? {}) as Record<string, unknown>;
  for (const provider of localProviders) {
    if (typeof raw[provider] === 'boolean') enabled[provider] = raw[provider];
    const level = captureLevelSchema.safeParse(levels[provider]);
    if (level.success) capture[provider] = level.data;
  }
  return { enabled, capture };
}

export async function readLocalObservation() {
  return parseState(await readStateFile()).enabled;
}
export async function readCaptureLevels() {
  return parseState(await readStateFile()).capture;
}
export async function captureLevel(provider: LocalProvider): Promise<CaptureLevel> {
  return (await readCaptureLevels())[provider] ?? 'status';
}

/** Rewrites the file atomically; callers go through `queueObservationChange`. */
export async function updateObservationState(change: (state: StateFile) => StateFile) {
  const { enabled, capture } = parseState(await readStateFile());
  await fs.mkdir(runnerConfig.state, { recursive: true });
  const tmp = `${stateFile()}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(change({ ...enabled, capture })), { mode: 0o600 });
  await fs.rename(tmp, stateFile());
}

let queue = Promise.resolve();
/** Serializes every change to the state file and the provider hook settings. */
export function queueObservationChange(operation: () => Promise<void>) {
  const next = queue.then(operation);
  queue = next.catch(() => {});
  return next;
}

export function setCaptureLevel(provider: LocalProvider, level: CaptureLevel) {
  return queueObservationChange(() =>
    updateObservationState((state) => ({
      ...state,
      capture: { ...state.capture, [provider]: level },
    })),
  );
}
