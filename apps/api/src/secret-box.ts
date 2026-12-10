import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from './config.js';
import { ConflictError } from './errors.js';

/** No usable CREWFLOOR_SECRET_KEY: secrets can be neither set nor read (409 at a route). */
export class MissingSecretKeyError extends ConflictError {
  constructor() {
    super('Set CREWFLOOR_SECRET_KEY (32 random bytes, base64) to store webhook secrets');
  }
}

function key() {
  const bytes = Buffer.from(config.secretKey, 'base64');
  if (bytes.length !== 32) throw new MissingSecretKeyError();
  return bytes;
}

/** AES-256-GCM; stored as iv(12) ‖ tag(16) ‖ ciphertext. The AAD binds the blob to its row. */
export function seal(plain: string, aad: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** Throws on a missing key, another row's blob or a tampered byte. */
export function open(sealed: Buffer, aad: string): string {
  const decipher = createDecipheriv('aes-256-gcm', key(), sealed.subarray(0, 12))
    .setAAD(Buffer.from(aad))
    .setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
}

/** The plaintext, or null when nothing is stored or the key cannot open it. */
export function tryOpen(sealed: Buffer | null, aad: string) {
  if (!sealed) return null;
  try {
    return open(sealed, aad);
  } catch {
    return null;
  }
}
