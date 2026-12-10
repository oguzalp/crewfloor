import { describe, expect, it } from 'vitest';
import { localWebhookNote, webhookSummary } from '../apps/web/components/settings/webhooks';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
const hosted = { webhookUrl: 'https://crew.example/api/v1/hooks/1' };

describe('tracker webhook row (#68)', () => {
  it('shows no secret and no delivery before setup', () => {
    expect(
      webhookSummary({
        ...hosted,
        webhookSecretSetAt: null,
        webhookLastAt: null,
        webhookStatus: null,
      }),
    ).toEqual({ secret: 'No signing secret', delivery: 'No delivery yet', failed: false });
  });
  it('shows when the secret was set and the last delivery', () => {
    expect(
      webhookSummary({
        ...hosted,
        webhookSecretSetAt: ago(120),
        webhookLastAt: ago(5),
        webhookStatus: 'ok',
      }),
    ).toEqual({
      secret: 'Signing secret set 2h ago',
      delivery: 'Last delivery 5m ago: ok',
      failed: false,
    });
  });
  it('flags a refused delivery', () => {
    const s = webhookSummary({
      ...hosted,
      webhookSecretSetAt: null,
      webhookLastAt: ago(0),
      webhookStatus: 'bad_signature',
    });
    expect(s.delivery).toBe('Last delivery Just now: bad signature');
    expect(s.failed).toBe(true);
  });
  it('names the hosted requirement for local mode', () => {
    expect(localWebhookNote).toContain('hosted control plane');
  });
});
