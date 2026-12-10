import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Synthetic deliveries (tests/fixtures/webhooks), signed at test time as each tracker does. */
export const TEST_SECRET = 'test-webhook-secret';
const hex = (secret: string, raw: string) => createHmac('sha256', secret).update(raw).digest('hex');

export function fixture(name: string, patch: Record<string, unknown> = {}) {
  const body = JSON.parse(
    readFileSync(new URL(`./fixtures/webhooks/${name}.json`, import.meta.url), 'utf8'),
  );
  return JSON.stringify({ ...body, ...patch });
}

export function signedHeaders(kind: string, raw: string, secret = TEST_SECRET) {
  const sig = hex(secret, raw);
  const id = randomUUID();
  const byKind: Record<string, Record<string, string>> = {
    github: { 'x-hub-signature-256': `sha256=${sig}`, 'x-github-delivery': id },
    linear: { 'linear-signature': sig, 'linear-delivery': id },
    jira: { 'x-hub-signature': `sha256=${sig}`, 'x-atlassian-webhook-identifier': id },
    asana: { 'x-hook-signature': sig },
    notion: { 'x-notion-signature': `sha256=${sig}` },
  };
  return { 'content-type': 'application/json', ...byKind[kind] };
}

/** One fixture per kind, and the external id it names. Linear gets a fresh timestamp. */
export const deliveries = () => [
  { kind: 'github', raw: fixture('github-issues'), id: '42' },
  {
    kind: 'linear',
    raw: fixture('linear-issue', { webhookTimestamp: Date.now() }),
    id: '9cfb482a-81e3-4154-b5b9-2c805e70a02d',
  },
  { kind: 'jira', raw: fixture('jira-issue-updated'), id: '10042' },
  { kind: 'asana', raw: fixture('asana-events'), id: '1201' },
  { kind: 'notion', raw: fixture('notion-page'), id: '153104cd-477e-809d-8dc4-ff2d96ae3090' },
];
