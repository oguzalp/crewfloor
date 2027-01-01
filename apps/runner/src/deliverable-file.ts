import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DELIVERABLE_MAX_BYTES, deliverableUploadSchema, isEnvFile } from '@crewfloor/shared';

type Args = { path?: string; content?: string; name?: string; title?: string };
type Folder = { folder?: string; privateFiles?: string[] };

const TOO_LARGE = 'The file is larger than 10 MB; make it smaller or split it';

/**
 * #159: the bytes `add_deliverable` sends. A path must be a regular file inside the run's folder
 * after its links are resolved, and never the runner's own credentials or an `.env` file. This
 * keeps an agent from handing over by accident what lies outside its folder.
 */
export async function readDeliverable(args: Args, env: Folder) {
  if ((args.path === undefined) === (args.content === undefined))
    throw new Error('Give either path, or name and content');
  const bytes =
    args.path === undefined ? Buffer.from(args.content!, 'utf8') : await readInside(args.path, env);
  if (args.path === undefined && !args.name) throw new Error('Give the file a name with content');
  if (bytes.length > DELIVERABLE_MAX_BYTES) throw new Error(TOO_LARGE);
  if (!bytes.length) throw new Error('The file is empty');
  const meta = deliverableUploadSchema.safeParse({
    name: args.name ?? path.basename(args.path!),
    ...(args.title?.trim() ? { title: args.title } : {}),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  if (!meta.success) throw new Error(meta.error.issues.map((x) => x.message).join('; '));
  return { meta: meta.data, bytes: new Uint8Array(bytes) };
}

/** Reads a file of the run's folder; see `readDeliverable` for what it refuses. */
export async function readInside(given: string, { folder, privateFiles = [] }: Folder) {
  if (!folder) throw new Error('This run has no folder; give name and content instead of path');
  const root = await fs.realpath(folder);
  const real = await fs.realpath(path.resolve(root, given)).catch(() => {
    throw new Error(`No file at ${given}`);
  });
  if (!real.startsWith(root.endsWith(path.sep) ? root : root + path.sep))
    throw new Error("The file is outside this run's folder");
  const secret = await Promise.all(privateFiles.map((f) => fs.realpath(f).catch(() => f)));
  if (secret.includes(real) || isEnvFile(path.basename(real)) || isEnvFile(path.basename(given)))
    throw new Error('This file can hold credentials, so it cannot be a deliverable');
  // NOFOLLOW and NONBLOCK: the resolved path may have been swapped for a link or a pipe since.
  const file = await fs.open(
    real,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('A deliverable must be a file, not a folder');
    if (stat.size > DELIVERABLE_MAX_BYTES) throw new Error(TOO_LARGE);
    return await file.readFile();
  } finally {
    await file.close();
  }
}
