import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import {
  backupFileName,
  redact,
  type BackupEntry,
  type MaintenanceResult,
} from '@crewfloor/shared';

type Spawn = (
  bin: string,
  args: string[],
  options: SpawnSyncOptions,
) => { status: number | null; stdout?: string | Buffer | null; stderr?: string | Buffer | null };

export type MaintenanceDeps = {
  root: string;
  spawn?: Spawn;
  /** Runs this runner is executing now; a restore would interrupt them. */
  activeRuns: () => number;
  /** Delivers the outbox; true only when it is empty afterwards. */
  drain: () => Promise<boolean>;
  setPaused: (paused: boolean) => void;
};

const services = ['api', 'worker', 'web'];

// The script's own errors are uncaught throws; psql reports "ERROR:" lines. Keep only those.
function failure(bin: string, r: ReturnType<Spawn>) {
  const lines = String(r.stderr ?? '')
    .split('\n')
    .filter((line) => /error/i.test(line))
    .slice(-3);
  return new Error(redact(lines.join(' ').trim() || `${bin} exited ${r.status}`).slice(0, 2000));
}

function call(deps: MaintenanceDeps, bin: string, args: string[], env?: NodeJS.ProcessEnv) {
  const r = (deps.spawn ?? spawnSync)(bin, args, { cwd: deps.root, encoding: 'utf8', env });
  if (r.status !== 0) throw failure(bin, r);
  return String(r.stdout ?? '');
}

/** Runs `pnpm backup`'s code path and returns the new file's name. */
export function backup(deps: MaintenanceDeps) {
  const out = call(deps, process.execPath, ['scripts/local.mjs', 'backup']);
  const file = /crewfloor-[\w.-]+?\.sql/.exec(out)?.[0];
  if (!file) throw new Error('Backup finished without reporting a file');
  return file;
}

/** Replaces the database with a file from `backups/`; always restarts the services. */
export async function restore(file: unknown, deps: MaintenanceDeps) {
  if (typeof file !== 'string' || !backupFileName.test(file))
    throw new Error('Invalid backup file name');
  const abs = path.join(deps.root, 'backups', file);
  if (!(await fs.stat(abs).catch(() => null))?.isFile())
    throw new Error(`Backup not found: ${file}`);
  if (deps.activeRuns() > 0) throw new Error('Finish or cancel active runs before restoring');
  const running = call(deps, 'docker', ['compose', 'ps', '--status', 'running', '--services']);
  if (!running.split(/\s+/).includes('api'))
    throw new Error('Restore from the UI needs the Docker stack; use pnpm restore');
  deps.setPaused(true);
  try {
    // Events for runs missing from the restored database would block the outbox forever.
    if (!(await deps.drain()))
      throw new Error('Runner could not deliver pending events; try again');
    let restoreError: unknown;
    try {
      call(deps, 'docker', ['compose', 'stop', ...services]);
      call(deps, process.execPath, ['scripts/local.mjs', 'restore', abs, '--confirm'], {
        ...process.env,
        CREWFLOOR_RESTORE_BY_RUNNER: String(process.pid),
      });
    } catch (e) {
      restoreError = e;
    }
    try {
      call(deps, 'docker', ['compose', 'start', ...services]);
    } catch (e) {
      throw restoreError ?? e;
    }
    if (restoreError) throw restoreError;
  } finally {
    deps.setPaused(false);
  }
}

/** The newest 20 files in `backups/`, newest first. */
export async function listBackups(root: string): Promise<BackupEntry[]> {
  const dir = path.join(root, 'backups');
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const entries = await Promise.all(
    names
      .filter((name) => backupFileName.test(name))
      .map(async (file) => {
        const stat = await fs.stat(path.join(dir, file)).catch(() => null);
        return stat?.isFile()
          ? { file, size: stat.size, modifiedAt: stat.mtime.toISOString() }
          : null;
      }),
  );
  return entries
    .filter((x): x is BackupEntry => !!x)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    .slice(0, 20);
}

/** Runs a backup or restore and records its result for the next heartbeat. */
export async function recordMaintenance(
  kind: MaintenanceResult['kind'],
  file: string | undefined,
  work: () => Promise<string | undefined>,
  save: (result: MaintenanceResult) => Promise<void>,
) {
  const at = () => new Date().toISOString();
  try {
    const done = await work();
    await save({ kind, ...((done ?? file) ? { file: done ?? file } : {}), at: at(), ok: true });
  } catch (e) {
    const error = redact((e as Error).message).slice(0, 2000);
    // Only a valid name is reported; the heartbeat schema rejects anything else.
    const named = typeof file === 'string' && backupFileName.test(file) ? { file } : {};
    await save({ kind, ...named, at: at(), ok: false, error });
    throw e;
  }
}
