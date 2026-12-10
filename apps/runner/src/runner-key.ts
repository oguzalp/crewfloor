import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { SEAL_HEADER_BYTES, SEAL_VERSION, sealInfo, type SealKey } from '@crewfloor/shared';

/** The runner's sealing key pair (#219): the browser seals pasted keys to it, only this host opens them. */
export type RunnerKey = SealKey & { privateKey: Buffer };

const jwkSchema = z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), d: z.string().min(1) });

function fromPrivate(d: Buffer): RunnerKey {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const publicKey = ecdh.getPublicKey();
  const keyId = crypto.createHash('sha256').update(publicKey).digest('hex').slice(0, 16);
  return { keyId, publicKey: publicKey.toString('base64'), privateKey: d };
}

// No parser message is passed on: JSON.parse quotes its input, which here is the private key.
function parse(text: string, where: string) {
  let jwk: z.infer<typeof jwkSchema> | undefined;
  try {
    jwk = jwkSchema.safeParse(JSON.parse(text)).data;
  } catch {
    jwk = undefined;
  }
  if (!jwk) throw new Error(`${where} does not hold a P-256 private key (JWK)`);
  return fromPrivate(Buffer.from(jwk.d, 'base64url'));
}

/**
 * `CREWFLOOR_RUNNER_KEY` when set, else the key file, created with mode 0600 on first start.
 * Losing it makes every sealed connection unreadable: they then need their key re-entered.
 */
export function loadRunnerKey(
  file = path.join(os.homedir(), '.crewfloor', 'runner-key'),
  fromEnv = process.env.CREWFLOOR_RUNNER_KEY,
): RunnerKey {
  if (fromEnv) return parse(fromEnv, 'CREWFLOOR_RUNNER_KEY');
  try {
    return parse(fs.readFileSync(file, 'utf8'), file);
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
  }
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = JSON.stringify(privateKey.export({ format: 'jwk' }));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // `wx`: a second runner starting at the same moment fails instead of overwriting the first key.
  fs.writeFileSync(file, jwk, { mode: 0o600, flag: 'wx' });
  return parse(jwk, file);
}

let cached: RunnerKey | undefined;
export const runnerKey = () => (cached ??= loadRunnerKey());

/** Opens an envelope from `sealSecret()` (packages/shared/src/sealed.ts); throws without the secret. */
export function openSecret(sealed: string, keyId: string | null | undefined, key: RunnerKey) {
  if (keyId !== key.keyId) throw new Error('it was sealed to another runner key');
  const bytes = Buffer.from(sealed, 'base64');
  if (bytes[0] !== SEAL_VERSION || bytes.length <= SEAL_HEADER_BYTES + 16)
    throw new Error('the sealed key is malformed');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(key.privateKey);
  const shared = ecdh.computeSecret(bytes.subarray(1, 66));
  const aes = crypto.hkdfSync('sha256', shared, Buffer.alloc(0), sealInfo(key.keyId), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(aes), bytes.subarray(66, 78));
  decipher.setAuthTag(bytes.subarray(-16));
  try {
    return Buffer.concat([decipher.update(bytes.subarray(78, -16)), decipher.final()]).toString();
  } catch {
    throw new Error('the sealed key does not open with this runner key');
  }
}
