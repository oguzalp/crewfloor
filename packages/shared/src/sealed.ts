import { z } from 'zod';

/**
 * Sealed credentials (#219). The browser seals a pasted key to the runner's P-256 public key:
 * ephemeral ECDH → HKDF-SHA-256 (info names the key id) → AES-256-GCM. Only the runner, which
 * holds the private key, can open it (apps/runner/src/runner-key.ts); the API stores ciphertext.
 * Envelope, base64: version (1 byte) | ephemeral public key (65, uncompressed) | IV (12) | ciphertext + tag.
 */
export const SEAL_VERSION = 1;
export const SEAL_HEADER_BYTES = 1 + 65 + 12;
export const sealInfo = (keyId: string) => `crewfloor-sealed-v1:${keyId}`;

export const keyIdSchema = z.string().regex(/^[0-9a-f]{16}$/, 'Invalid runner key id');
/** The runner's public sealing key, reported in its heartbeat. */
export const sealKeySchema = z.object({
  keyId: keyIdSchema,
  publicKey: z.string().regex(/^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/),
});
export type SealKey = z.infer<typeof sealKeySchema>;
/** A sealed envelope: base64 that starts with the version byte and holds at least one byte of text. */
export const sealedSecretSchema = z
  .string()
  .max(20000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Invalid sealed key')
  .refine((x) => {
    // Zod runs this even after the regex failed; atob throws on anything that is not base64.
    try {
      const bytes = atob(x);
      return bytes.charCodeAt(0) === SEAL_VERSION && bytes.length > SEAL_HEADER_BYTES + 16;
    } catch {
      return false;
    }
  }, 'Invalid sealed key');

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Seals `secret` for the runner key with WebCrypto (browser and Node alike). */
export async function sealSecret(secret: string, key: SealKey) {
  const subtle = globalThis.crypto.subtle;
  const curve = { name: 'ECDH', namedCurve: 'P-256' } as const;
  const runner = await subtle.importKey('raw', fromBase64(key.publicKey), curve, false, []);
  const ephemeral = await subtle.generateKey(curve, true, ['deriveBits']);
  const shared = await subtle.deriveBits(
    { name: 'ECDH', public: runner },
    ephemeral.privateKey,
    256,
  );
  const hkdf = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const aes = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(sealInfo(key.keyId)),
    },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const text = new TextEncoder().encode(secret);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, text));
  const publicKey = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
  return toBase64(new Uint8Array([SEAL_VERSION, ...publicKey, ...iv, ...sealed]));
}

/** What a command carries so the runner can resolve a credential: a host variable or a sealed key. */
export const credentialCarrierSchema = z.object({
  name: z.string(),
  credentialRef: z.string().nullable(),
  sealed: z.string().nullable().optional(),
  keyId: z.string().nullable().optional(),
  // #75: the connection's base URL; a code host token is only ever sent there.
  baseUrl: z.string().nullable().optional(),
  // #8: a `github_app` connection holds the App's private key; tokens are minted from it.
  kind: z.string().optional(),
  appId: z.string().nullable().optional(),
  // #9: `oauth` = the sealed content is a token set the runner refreshes.
  credentialSource: z.string().optional(),
});
export type CredentialCarrier = z.infer<typeof credentialCarrierSchema>;
