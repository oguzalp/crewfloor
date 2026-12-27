import { createHmac } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { ScheduleWebhook } from '@crewfloor/shared';
import { header, hmac, same, sha256, type Verdict } from './webhook-kinds.js';

/**
 * How a message to a schedule's address proves its sender (#192), and the key that tells a repeat.
 * `standard` is github.com/standard-webhooks/standard-webhooks (read 2026-12-26).
 */
export type Checked =
  | { verdict: 'ok'; key: string; /** Only a repeat within this many minutes. */ within?: number }
  | { verdict: Exclude<Verdict, 'ok'> };

const STANDARD_WINDOW_S = 300;
const SAME_BODY_MINUTES = 10;
// Read in this order; without one of them the body itself is the key.
const idHeaders = ['idempotency-key', 'webhook-id', 'x-github-delivery', 'request-id'];

/** The key bytes of a Standard Webhooks secret (`whsec_` + base64), or null when it is not one. */
export function standardKey(secret: string) {
  const text = secret.replace(/^whsec_/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const key = Buffer.from(text, 'base64');
  return key.length >= 16 ? key : null;
}

function checkStandard(
  secret: string,
  raw: Buffer,
  headers: IncomingHttpHeaders,
  now: number,
): Checked {
  const id = header(headers, 'webhook-id');
  const sentAt = header(headers, 'webhook-timestamp');
  const key = standardKey(secret);
  if (!id || id.length > 200 || !sentAt || !/^\d{1,12}$/.test(sentAt) || !key)
    return { verdict: 'bad_signature' };
  const expected = createHmac('sha256', key).update(`${id}.${sentAt}.`).update(raw);
  const signature = `v1,${expected.digest('base64')}`;
  // Several signatures while the sender changes its secret.
  const given = (header(headers, 'webhook-signature') ?? '').split(' ').slice(0, 10);
  if (!given.filter((x) => same(x, signature)).length) return { verdict: 'bad_signature' };
  if (Math.abs(now / 1000 - Number(sentAt)) > STANDARD_WINDOW_S) return { verdict: 'stale' };
  return { verdict: 'ok', key: `id:${id}` };
}

export function checkSender(
  { auth, header: name }: Pick<ScheduleWebhook, 'auth' | 'header'>,
  secret: string,
  raw: Buffer,
  headers: IncomingHttpHeaders,
  now = Date.now(),
): Checked {
  if (auth === 'standard') return checkStandard(secret, raw, headers, now);
  if (auth === 'signature') {
    const given = header(headers, name.toLowerCase())?.replace(/^sha256=/, '');
    if (!same(given, hmac(secret, raw))) return { verdict: 'bad_signature' };
    // An id header is not signed, so a replay could change it; the signed body cannot be changed.
    return { verdict: 'ok', key: `body:${sha256(raw)}` };
  }
  const token = header(headers, 'authorization')?.replace(/^Bearer /i, '');
  if (!same(token, secret)) return { verdict: 'bad_signature' };
  const id = idHeaders.map((h) => header(headers, h)).find((x) => x && x.length <= 200);
  return id
    ? { verdict: 'ok', key: `id:${id}` }
    : { verdict: 'ok', key: `body:${sha256(raw)}`, within: SAME_BODY_MINUTES };
}
