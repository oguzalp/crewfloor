import { describe, expect, it } from 'vitest';
import {
  deliveryId,
  extractIds,
  sha256,
  verify,
  type HookKind,
} from '../apps/api/src/webhook-kinds';
import { deliveries, fixture, signedHeaders, TEST_SECRET } from './webhook-fixtures';

const buf = (raw: string) => Buffer.from(raw);
const body = (raw: string) => JSON.parse(raw);

describe('webhook signatures (#68)', () => {
  it("matches GitHub's and Atlassian's documented test vectors", () => {
    const secret = "It's a Secret to Everybody";
    expect(
      verify('github', secret, buf('Hello, World!'), {
        'x-hub-signature-256':
          'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
      }),
    ).toBe('ok');
    expect(
      verify('jira', secret, buf('Hello World!'), {
        'x-hub-signature':
          'sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9',
      }),
    ).toBe('ok');
  });

  it.each(deliveries())(
    'accepts a signed $kind delivery and names its task',
    ({ kind, raw, id }) => {
      const k = kind as HookKind;
      expect(verify(k, TEST_SECRET, buf(raw), signedHeaders(kind, raw))).toBe('ok');
      expect(extractIds(k, body(raw))).toContain(id);
    },
  );

  it.each(deliveries())(
    'refuses a $kind delivery with another secret, a changed body or none',
    ({ kind, raw }) => {
      const k = kind as HookKind;
      expect(verify(k, TEST_SECRET, buf(raw), signedHeaders(kind, raw, 'other-secret'))).toBe(
        'bad_signature',
      );
      expect(verify(k, TEST_SECRET, buf(raw + ' '), signedHeaders(kind, raw))).toBe(
        'bad_signature',
      );
      expect(verify(k, TEST_SECRET, buf(raw), {})).toBe('bad_signature');
    },
  );

  it('refuses a signature of the wrong length without throwing', () => {
    expect(verify('github', TEST_SECRET, buf('{}'), { 'x-hub-signature-256': 'sha256=ab' })).toBe(
      'bad_signature',
    );
    expect(verify('asana', TEST_SECRET, buf('{}'), { 'x-hook-signature': 'é'.repeat(64) })).toBe(
      'bad_signature',
    );
  });

  it('refuses a Linear delivery signed more than 60 s ago, or without a timestamp', () => {
    const now = Date.now();
    const old = fixture('linear-issue', { webhookTimestamp: now - 61_000 });
    expect(verify('linear', TEST_SECRET, buf(old), signedHeaders('linear', old), now)).toBe(
      'stale',
    );
    const recent = fixture('linear-issue', { webhookTimestamp: now - 30_000 });
    expect(verify('linear', TEST_SECRET, buf(recent), signedHeaders('linear', recent), now)).toBe(
      'ok',
    );
    const none = fixture('linear-issue', { webhookTimestamp: undefined });
    expect(verify('linear', TEST_SECRET, buf(none), signedHeaders('linear', none), now)).toBe(
      'stale',
    );
  });
});

describe('webhook ids (#68)', () => {
  it('drops a GitHub pull request and reads nothing from a ping', () => {
    expect(extractIds('github', body(fixture('github-pr-comment')))).toEqual([]);
    expect(extractIds('github', { zen: 'Keep it simple.', hook_id: 1 })).toEqual([]);
  });

  it('takes the issue of a Linear comment and the page of a Notion comment', () => {
    expect(extractIds('linear', body(fixture('linear-comment')))).toEqual([
      '9cfb482a-81e3-4154-b5b9-2c805e70a02d',
    ]);
    expect(extractIds('notion', body(fixture('notion-comment')))).toEqual([
      '153104cd-477e-809d-8dc4-ff2d96ae3090',
    ]);
  });

  it('takes Asana tasks and the task of a story, and nothing from a heartbeat', () => {
    expect(extractIds('asana', body(fixture('asana-events')))).toEqual(['1201', '1202']);
    expect(extractIds('asana', { events: [] })).toEqual([]);
  });

  it('reads no ids from a shape it does not know, and caps ids at 100', () => {
    expect(extractIds('jira', undefined)).toEqual([]);
    expect(extractIds('linear', { type: 'Project', data: { id: 'p' } })).toEqual([]);
    const events = Array.from({ length: 150 }, (_, i) => ({
      resource: { gid: String(i), resource_type: 'task' },
    }));
    expect(extractIds('asana', { events })).toHaveLength(100);
  });

  it("uses the tracker's delivery id, Notion's body id, or the body hash for Asana", () => {
    const raw = buf('{"id":"n-1"}');
    expect(deliveryId('github', raw, { 'x-github-delivery': 'g-1' }, {})).toBe('g-1');
    expect(deliveryId('notion', raw, {}, { id: 'n-1' })).toBe('n-1');
    expect(deliveryId('asana', raw, {}, {})).toBe(sha256(raw));
    expect(deliveryId('jira', raw, { 'x-atlassian-webhook-identifier': 'x'.repeat(201) }, {})).toBe(
      sha256(raw),
    );
  });
});
