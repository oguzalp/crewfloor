import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { NotificationFormat, NotificationItem } from '@crewfloor/shared';
import { notificationMessage } from '@crewfloor/shared';
import { config } from './config.js';

const TIMEOUT_MS = 10000;

const ranges = (list: string[]) => {
  const block = new BlockList();
  for (const range of list) {
    const [net, bits] = range.split('/') as [string, string];
    block.addSubnet(net, Number(bits), isIP(net) === 6 ? 'ipv6' : 'ipv4');
  }
  return block;
};
const PRIVATE = ranges([
  ...['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '100.64.0.0/10'],
  ...['::1/128', 'fc00::/7'],
]);
// Cloud metadata, "this host", multicast, and IPv6 forms that wrap an IPv4 address.
const NEVER = ranges([
  ...['169.254.0.0/16', '0.0.0.0/8', '224.0.0.0/3'],
  ...['::/128', 'fe80::/10', 'ff00::/8', '64:ff9b::/96', '2002::/16'],
]);
const inside = (list: BlockList, address: string) =>
  list.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');

/** Its text is ours: no address, no answer body. Safe to store and show. */
export class NotificationError extends Error {}

/** The address as a URL, or an error that says what is wrong with it. */
export function parseAddress(raw: string, format: NotificationFormat) {
  if (!URL.canParse(raw)) throw new NotificationError('Enter a full web address, with https://');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new NotificationError('The address must start with https://');
  if (url.username || url.password)
    throw new NotificationError('An address with a user name or password in it is not supported');
  if (format === 'ntfy' && !/^\/[-\w]{1,64}\/?$/.test(url.pathname))
    throw new NotificationError('An ntfy address ends in its topic, like https://ntfy.sh/my-topic');
  return url;
}

/** Resolves the host once and checks it, so the connection goes to the address that was checked. */
export async function checkedHost(url: URL, hosted = config.hosted) {
  const name = url.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(name)
    ? [{ address: name, family: isIP(name) }]
    : await lookup(name, { all: true }).catch(() => []);
  if (!found.length) throw new NotificationError('The host was not found');
  if (found.some((x) => inside(NEVER, x.address)))
    throw new NotificationError('This address is not allowed');
  const local = found.every((x) => inside(PRIVATE, x.address));
  if (hosted && found.some((x) => inside(PRIVATE, x.address)))
    throw new NotificationError('A hosted Crewfloor cannot send to a private address');
  if (url.protocol === 'http:' && !local)
    throw new NotificationError('Use https:// (http:// works only for a private address)');
  return found;
}

const slackText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The request for one message: where it goes and its JSON body. */
export function notificationRequest(
  format: NotificationFormat,
  address: URL,
  items: NotificationItem[],
  origin = config.origin,
): { url: URL; body: Record<string, unknown> } {
  const { title, lines, path } = notificationMessage(items);
  const link = new URL(path, origin).href;
  if (format === 'slack') {
    const text = [`*${slackText(title).replace(/\*/g, '')}*`, ...lines.map(slackText)].join('\n');
    return { url: address, body: { text: `${text}\n<${link}|Open in Crewfloor>` } };
  }
  if (format === 'ntfy') {
    // ntfy takes JSON on the server's root address; headers could not carry every letter.
    const url = new URL('/', address);
    url.search = address.search;
    const topic = address.pathname.replaceAll('/', '');
    return { url, body: { topic, title, message: lines.join('\n') || title, click: link } };
  }
  const list = items.map(({ path: to, ...x }) => ({ ...x, url: new URL(to, origin).href }));
  return { url: address, body: { title, text: lines.join('\n'), url: link, items: list } };
}

const reasons: Record<string, string> = {
  ECONNREFUSED: 'The connection was refused',
  ECONNRESET: 'The connection was closed',
  EHOSTUNREACH: 'The host cannot be reached',
  ENETUNREACH: 'The host cannot be reached',
  ABORT_ERR: 'No answer within 10 seconds',
};
/** What went wrong, without the address: a raw error can name it. */
export const notificationFailure = (e: unknown) => {
  if (e instanceof NotificationError) return e.message;
  const code = String((e as { code?: unknown } | null)?.code ?? '');
  if (/CERT|TLS|SSL/.test(code)) return 'The secure connection failed (certificate)';
  return reasons[code] ?? 'The message could not be sent';
};

/** Posts JSON once: no redirects, the answer's body is not read. */
export async function postJson(
  url: URL,
  body: unknown,
  { hosted = config.hosted, timeoutMs = TIMEOUT_MS } = {},
) {
  const signal = AbortSignal.timeout(timeoutMs);
  const late = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () =>
      reject(new NotificationError(`No answer within ${Math.round(timeoutMs / 1000)} seconds`)),
    ),
  );
  const send = async () => {
    const found = await checkedHost(url, hosted);
    const data = Buffer.from(JSON.stringify(body));
    const status = await new Promise<number>((resolve, reject) => {
      const request = (url.protocol === 'https:' ? https : http).request(
        url,
        {
          method: 'POST',
          agent: false,
          signal,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': data.length,
            'User-Agent': 'Crewfloor',
          },
          // The address checked above, so a name cannot change where it points in between.
          lookup: (_host, options, done) =>
            options.all ? done(null, found) : done(null, found[0]!.address, found[0]!.family),
        },
        (response) => {
          resolve(response.statusCode ?? 0);
          response.destroy();
        },
      );
      request.on('error', reject);
      request.end(data);
    });
    if (status >= 300 && status < 400)
      throw new NotificationError(`The address redirects (HTTP ${status}); enter the final one`);
    if (status < 200 || status >= 300)
      throw new NotificationError(`The address answered HTTP ${status}`);
  };
  await Promise.race([send(), late]);
}
