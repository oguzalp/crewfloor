/**
 * `pnpm tasks import <issue link or key>` (#222): signs in with your Crewfloor account and calls the
 * same API as the Import drawer. The password is asked each time, not echoed and not stored.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

/** Signs in, imports, signs out. Throws the API's message, or why it could not be reached. */
export async function importLink(base, link, account, request = fetch) {
  const { protocol, hostname } = new URL(base);
  if (protocol !== 'https:' && !LOOPBACK.includes(hostname))
    throw new Error(`Refusing to send your password to ${base} without HTTPS`);
  const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  const post = async (route, body) => {
    const response = await request(`${base}/api/v1/${route}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }).catch(() => {
      throw new Error(`Cannot reach the API at ${base}; is Crewfloor running?`);
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || `The API answered ${response.status}`);
    return { json, response };
  };
  const { response } = await post('auth/login', account);
  headers.cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
  try {
    return (await post('task-imports', { link })).json;
  } finally {
    // A failed sign-out only leaves a session that expires by itself.
    await post('auth/logout', {}).catch(() => {});
  }
}

async function askAccount() {
  // Typed characters go to this sink while the password is read, so it is never echoed.
  let hidden = false;
  const output = new Writable({
    write: (chunk, _encoding, done) => {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = readline.createInterface({
    input: process.stdin,
    output,
    terminal: !!process.stdin.isTTY,
  });
  rl.on('SIGINT', () => process.exit(130));
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt, secret = false) => {
    process.stdout.write(prompt);
    hidden = secret;
    const { value } = await lines.next();
    if (secret) process.stdout.write('\n');
    hidden = false;
    return typeof value === 'string' ? value : '';
  };
  const account = { username: await ask('Username: '), password: await ask('Password: ', true) };
  rl.close();
  return account;
}

async function main([command, link]) {
  if (command !== 'import' || !link) {
    console.error('Usage: pnpm tasks import <issue link or key>');
    process.exitCode = 2;
    return;
  }
  const envFile = path.resolve(import.meta.dirname, '../.env');
  const file = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : {};
  const base = process.env.API_URL || file.API_URL || 'http://127.0.0.1:4310';
  try {
    const done = await importLink(base, link, await askAccount());
    console.log(
      done.added
        ? `Importing "${done.title}" from ${done.sourceName}.`
        : `"${done.title}" was already picked in ${done.sourceName}; nothing changed.`,
    );
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2));
