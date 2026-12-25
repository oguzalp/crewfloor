import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  approvalTitle,
  createNotificationChannelSchema,
  notificationMessage,
  type NotificationItem,
} from '../packages/shared/src/index';
import {
  checkedHost,
  notificationFailure,
  notificationRequest,
  parseAddress,
  postJson,
} from '../apps/api/src/notification-send';
import { createNotifier } from '../apps/web/components/shell/lib/notifier';
import { parseNotifyPrefs } from '../apps/web/components/shell/lib/notify-prefs';

const item = (n: number, more: Partial<NotificationItem> = {}): NotificationItem => ({
  event: 'needs_you',
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Ada has a question`,
  agent: 'Ada',
  task: `Task ${n}`,
  path: `/runs/${n}?approvals=1`,
  at: '2026-12-25T10:00:00.000Z',
  ...more,
});

describe('notification text (#179)', () => {
  it('says what an approval asks without its command, file or error', () => {
    const secret = 'curl -H token:abc';
    const titles = [
      approvalTitle({ toolName: 'Bash', title: secret, input: { command: secret } }, 'Ada'),
      approvalTitle({ toolName: 'Write', input: { file_path: secret, content: secret } }, null),
      approvalTitle({ kind: 'budget', title: secret }, 'Ada'),
      approvalTitle({ kind: 'routine', title: secret }, 'Ada'),
      approvalTitle({ kind: 'batch', title: secret }, null),
      approvalTitle(
        {
          kind: 'workflow',
          action: 'step_failed',
          stepName: 'Build',
          error: secret,
          title: secret,
        },
        null,
      ),
      approvalTitle({ kind: 'workflow', action: 'start_step', stepName: 'Merge' }, null),
      approvalTitle({ kind: 'workflow', action: 'deliverables', stepName: 'Draft' }, null),
      approvalTitle(
        {
          toolName: 'AskUserQuestion',
          input: {
            questions: [
              {
                question: secret,
                header: 'H',
                multiSelect: false,
                options: [
                  { label: 'a', description: 'a' },
                  { label: 'b', description: 'b' },
                ],
              },
            ],
          },
        },
        'Ada',
      ),
    ];
    expect(titles.join('\n')).not.toContain('curl');
    expect(titles).toEqual([
      expect.stringMatching(/^Ada asks for permission to /),
      'An agent asks for permission to change files',
      'Ada is waiting on a budget limit',
      'A routine is waiting for your go-ahead',
      'A batch is paused',
      'Step “Build” stopped and needs you',
      'Step “Merge” is waiting for your approval',
      'Step “Draft” has files for you to review',
      'Ada has a question',
    ]);
  });

  it('puts a burst in one message', () => {
    expect(notificationMessage([item(1)])).toEqual({
      title: 'Ada has a question',
      lines: ['Task 1'],
      path: '/runs/1?approvals=1',
    });
    const many = notificationMessage(Array.from({ length: 14 }, (_, i) => item(i)));
    expect(many.title).toBe('14 items need you');
    expect(many.lines).toHaveLength(10);
    expect(many.lines.at(-1)).toBe('and 5 more');
    expect(many.path).toBe('/runs?approvals=1');
    const mixed = notificationMessage([item(1), item(2, { event: 'run_failed' })]);
    expect(mixed.title).toBe('2 updates from Crewfloor');
  });

  it('builds each format', () => {
    const items = [item(1, { title: 'Şule & <!channel>', task: 'Ödeme <b>' })];
    const url = (x: string) => new URL(x);
    const origin = 'https://crew.example';
    const slack = notificationRequest('slack', url('https://hooks.example/x'), items, origin);
    expect(slack.body).toEqual({
      text: '*Şule &amp; &lt;!channel&gt;*\nÖdeme &lt;b&gt;\n<https://crew.example/runs/1?approvals=1|Open in Crewfloor>',
    });
    const ntfy = notificationRequest('ntfy', url('https://ntfy.sh/top-1?auth=x'), items, origin);
    expect(ntfy.url.href).toBe('https://ntfy.sh/?auth=x');
    expect(ntfy.body).toEqual({
      topic: 'top-1',
      title: 'Şule & <!channel>',
      message: 'Ödeme <b>',
      click: 'https://crew.example/runs/1?approvals=1',
    });
    const json = notificationRequest('json', url('https://x.example/'), items, origin);
    expect(json.body).toMatchObject({
      url: 'https://crew.example/runs/1?approvals=1',
      items: [{ event: 'needs_you', task: 'Ödeme <b>', url: expect.any(String) }],
    });
  });

  it('needs an event and defaults to what needs a person', () => {
    const input = { name: 'S', format: 'slack', address: 'https://x.example' };
    expect(createNotificationChannelSchema.parse(input).events).toEqual([
      'needs_you',
      'run_failed',
    ]);
    expect(createNotificationChannelSchema.safeParse({ ...input, events: [] }).success).toBe(false);
  });
});

describe('where a webhook may send (#179)', () => {
  const check = (address: string, hosted = false) => checkedHost(new URL(address), hosted);

  it('takes https, and http only for a private address', async () => {
    await expect(check('https://93.184.216.34/x')).resolves.toHaveLength(1);
    await expect(check('http://93.184.216.34/x')).rejects.toThrow('Use https');
    for (const host of [
      '127.0.0.1',
      '192.168.1.5',
      '10.1.1.1',
      '100.100.1.1',
      '[::1]',
      '[fd00::1]',
    ])
      await expect(check(`http://${host}/x`)).resolves.toHaveLength(1);
  });

  it('refuses private addresses when hosted, in every spelling', async () => {
    for (const host of [
      '127.0.0.1',
      '2130706433',
      '0x7f.1',
      '10.0.0.1',
      '[::1]',
      '[::ffff:10.0.0.1]',
    ])
      await expect(check(`https://${host}/x`, true)).rejects.toThrow('private address');
  });

  it('never sends to metadata, this-host or wrapped addresses', async () => {
    for (const host of [
      '169.254.169.254',
      '0.0.0.0',
      '[fe80::1]',
      '[::ffff:169.254.169.254]',
      '[64:ff9b::a00:1]',
      '[2002:a00:1::]',
    ])
      await expect(check(`https://${host}/x`)).rejects.toThrow('not allowed');
  });

  it('refuses addresses it cannot use', () => {
    expect(() => parseAddress('nope', 'json')).toThrow('full web address');
    expect(() => parseAddress('ftp://x.example', 'json')).toThrow('https://');
    expect(() => parseAddress('https://a:b@x.example', 'json')).toThrow('password');
    expect(() => parseAddress('https://ntfy.sh/', 'ntfy')).toThrow('topic');
    expect(parseAddress('https://ntfy.sh/a_b-1', 'ntfy').host).toBe('ntfy.sh');
  });
});

describe('sending (#179)', () => {
  let server: http.Server;
  let base: string;
  const got: string[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      got.push(req.url!);
      if (req.url === '/slow') return;
      if (req.url === '/moved') return void res.writeHead(302, { Location: '/ok' }).end();
      res.writeHead(req.url === '/ok' ? 200 : 404).end('the secret is s3cret');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const failure = (path: string) =>
    postJson(new URL(path, base), {}, { hosted: false, timeoutMs: 1000 }).then(
      () => null,
      notificationFailure,
    );

  it('follows no redirect, stops waiting, and names no address or answer', async () => {
    expect(await failure('/ok')).toBeNull();
    got.length = 0;
    expect(await failure('/moved')).toContain('redirects (HTTP 302)');
    expect(got).toEqual(['/moved']);
    expect(await failure('/gone')).toBe('The address answered HTTP 404');
    expect(await failure('/slow')).toBe('No answer within 1 seconds');
    expect(await failure('http://127.0.0.1:1/s3cret')).toBe('The connection was refused');
    expect(notificationFailure(new Error('connect https://x/s3cret'))).not.toContain('s3cret');
  });
});

describe('browser notifications (#179)', () => {
  const setup = () => {
    const shown: string[][] = [];
    const asked: (string | null)[] = [];
    const state = { items: [] as NotificationItem[], now: '2026-12-25T10:00:00.000Z', onWait() {} };
    const notifier = createNotifier({
      load: async (since) => {
        asked.push(since);
        return { now: state.now, items: since ? state.items : [] };
      },
      show: (items) => shown.push(items.map((x) => x.task!)),
      wait: async () => state.onWait(),
    });
    return { shown, asked, state, notifier };
  };

  it('tells once, together, and only what is still open after the wait', async () => {
    const { shown, asked, state, notifier } = setup();
    await notifier.poll();
    state.items = [item(1)];
    state.onWait = () => void (state.items = [item(1), item(2)]);
    await notifier.poll();
    await notifier.poll();
    expect(shown).toEqual([['Task 1', 'Task 2']]);
    state.items = [item(3)];
    state.onWait = () => void (state.items = []);
    await notifier.poll();
    expect(shown).toHaveLength(1);
    // It never asks for anything older than the moment it was turned on.
    expect(new Set(asked)).toEqual(new Set([null, '2026-12-25T10:00:00.000Z']));
    state.items = [];
    state.now = '2026-12-25T11:00:00.000Z';
    await notifier.poll();
    await notifier.poll();
    expect(asked.at(-1)).toBe('2026-12-25T10:59:00.000Z');
  });

  it('shows nothing after it was stopped', async () => {
    const { shown, state, notifier } = setup();
    await notifier.poll();
    state.items = [item(1)];
    state.onWait = () => notifier.stop();
    await notifier.poll();
    expect(shown).toEqual([]);
  });

  it('is off until turned on, and survives damaged storage', () => {
    expect(parseNotifyPrefs(null)).toEqual({ on: false, events: ['needs_you', 'run_failed'] });
    expect(parseNotifyPrefs('{')).toMatchObject({ on: false });
    expect(parseNotifyPrefs('{"on":true,"events":["run_done","x"]}')).toEqual({
      on: true,
      events: ['run_done'],
    });
  });
});
