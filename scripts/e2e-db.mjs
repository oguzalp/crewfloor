import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

const root = path.resolve(import.meta.dirname, '..');

/** The app's database URL and the browser tests' `<db>_e2e` beside it (#189). */
export function e2eDatabase() {
  const envFile = path.join(root, '.env');
  const file = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : {};
  const base = new URL(
    process.env.DATABASE_URL ||
      file.DATABASE_URL ||
      'postgres://agent:agent@127.0.0.1:54329/crewfloor',
  );
  // Already pointed at the test database (the Playwright config sets it): back to the app's.
  base.pathname = base.pathname.replace(/_e2e$/, '');
  const name = `${base.pathname.slice(1)}_e2e`;
  const url = new URL(base);
  url.pathname = `/${name}`;
  return { base: base.href, name, url: url.href };
}
