import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../apps/api/src/config';
import { MissingSecretKeyError, open, seal, tryOpen } from '../apps/api/src/secret-box';

describe('secret box (#68)', () => {
  const previous = config.secretKey;
  beforeAll(() => {
    config.secretKey = randomBytes(32).toString('base64');
  });
  afterAll(() => {
    config.secretKey = previous;
  });

  it('round-trips and never stores the plaintext', () => {
    const id = randomUUID();
    const sealed = seal('hunter2-hunter2', id);
    expect(sealed.toString('utf8')).not.toContain('hunter2');
    expect(open(sealed, id)).toBe('hunter2-hunter2');
  });

  it("refuses another row's blob and a tampered byte", () => {
    const id = randomUUID();
    const sealed = seal('hunter2-hunter2', id);
    expect(() => open(sealed, randomUUID())).toThrow();
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] ^= 1;
    expect(() => open(tampered, id)).toThrow();
    expect(tryOpen(tampered, id)).toBeNull();
    expect(tryOpen(null, id)).toBeNull();
  });

  it('refuses to seal without a 32-byte key', () => {
    config.secretKey = '';
    expect(() => seal('x', 'y')).toThrow(MissingSecretKeyError);
    config.secretKey = randomBytes(16).toString('base64');
    expect(() => seal('x', 'y')).toThrow(MissingSecretKeyError);
    config.secretKey = randomBytes(32).toString('base64');
  });
});
