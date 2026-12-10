// Node only (node:crypto), so kept out of the package index that the web app loads.
import { createHash } from 'node:crypto';

/** A stable v4-shaped UUID per seed, so a retried comment finds the first one by id. */
export function uuidV4From(seed: string) {
  const b = createHash('sha256').update(seed).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The id the Linear adapter gives the comment it posts for an outbox `key` on an issue. */
export const linearCommentId = (externalId: string, key: string) =>
  uuidV4From(`${externalId}:${key}`);
