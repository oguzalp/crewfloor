/**
 * `pnpm auth:reset-password <username>` (#135): sets a new password from the host and ends every
 * session of that account. Reads DATABASE_URL like the API; asks twice without echo.
 */
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { resetPassword } from './auth.js';
import { closeDatabase } from './db.js';

const username = process.argv[2];
if (!username) {
  console.error('Usage: pnpm auth:reset-password <username>');
  process.exit(2);
}
// Typed characters go to this sink, so the password is never echoed.
const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
const rl = readline.createInterface({
  input: process.stdin,
  output: silent,
  terminal: !!process.stdin.isTTY,
});
rl.on('SIGINT', () => process.exit(130));
const lines = rl[Symbol.asyncIterator]();
const ask = async (prompt: string) => {
  process.stdout.write(prompt);
  const { value } = await lines.next();
  process.stdout.write('\n');
  return typeof value === 'string' ? value : '';
};

try {
  const password = await ask('New password: ');
  if ((await ask('Repeat it: ')) !== password) throw new Error('The passwords do not match');
  await resetPassword(username, password);
  console.log(`Password changed for ${username}; every session of the account has ended.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  rl.close();
  await closeDatabase();
}
