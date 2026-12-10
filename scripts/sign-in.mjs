/**
 * The one sign-in for tests and scripts (#135): runs first-time setup with APP_TOKEN when the
 * workspace has no account yet, else signs in. The account comes from CREWFLOOR_TEST_USER and
 * CREWFLOOR_TEST_PASSWORD; the defaults suit the dev and test databases only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

const envFile = path.resolve(import.meta.dirname, '../.env');
const fromEnv = (name) =>
  process.env[name] ||
  (fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8'))[name] : undefined);

export const testAccount = () => ({
  username: fromEnv('CREWFLOOR_TEST_USER') || 'crewfloor-test',
  password: fromEnv('CREWFLOOR_TEST_PASSWORD') || 'crewfloor-test-password',
});

/**
 * Signs in to the API at `base` (an API or web origin, no `/api/v1`). Returns the headers a
 * cookie request needs: the session cookie and the same-origin marker the CSRF check asks for.
 * @param {string} base
 * @param {{ appToken?: string }} [options]
 * @returns {Promise<{ cookie: string; 'sec-fetch-site': string }>}
 */
export async function signIn(base, { appToken = fromEnv('APP_TOKEN') } = {}) {
  const account = testAccount();
  const post = (action, body) =>
    fetch(`${base}/api/v1/auth/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const status = await fetch(`${base}/api/v1/auth/status`);
  if (!status.ok) throw new Error(`Sign-in failed: status ${status.status}; is the API running?`);
  const response = (await status.json()).setupRequired
    ? await post('setup', { appToken, ...account })
    : await post('login', account);
  if (!response.ok)
    throw new Error(`Sign-in failed: ${response.status} ${(await response.json()).error}`);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Sign-in failed: no session cookie');
  return { cookie, 'sec-fetch-site': 'same-origin' };
}
