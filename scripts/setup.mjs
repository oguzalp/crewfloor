import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { upgradeEnv } from './env-upgrade.mjs';
const root = path.resolve(import.meta.dirname, '..');
try {
  const envFile = path.join(root, '.env');
  const current = await fs.readFile(envFile, 'utf8');
  const upgraded = upgradeEnv(current);
  let text = upgraded.text;
  // #68: an older .env gets the webhook sealing key once; an existing one is never replaced.
  const addKey = !/^CREWFLOOR_SECRET_KEY=/m.test(text);
  if (addKey)
    text = `${text.replace(/\n*$/, '\n')}CREWFLOOR_SECRET_KEY=${randomBytes(32).toString('base64')}\n`;
  if (text !== current) await fs.writeFile(envFile, text, { mode: 0o600 });
  if (upgraded.changed)
    console.log(
      'Existing .env preserved; added DB_NAME and DB_VOLUME so your Agent Manager data stays in use.',
    );
  if (addKey)
    console.log('Existing .env preserved; added CREWFLOOR_SECRET_KEY for webhook secrets.');
  if (text === current) console.log('Existing .env preserved.');
} catch {
  const template = await fs.readFile(path.join(root, '.env.example'), 'utf8');
  await fs.writeFile(
    path.join(root, '.env'),
    template
      .replace('replace-with-a-long-random-password', randomBytes(24).toString('base64url'))
      .replace('replace-with-a-different-random-token', randomBytes(32).toString('base64url'))
      .replace('replace-with-a-secret-key', randomBytes(32).toString('base64')),
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    'Created .env with private local credentials. APP_TOKEN is the one-time setup token for your account.',
  );
}
await fs.mkdir(path.join(root, '.local'), { recursive: true });
if (process.env.CREWFLOOR_CLI !== '1')
  console.log(
    'Sign in to the provider CLIs (or set their host API keys), set PROJECT_ROOTS, then run pnpm start:local.',
  );
