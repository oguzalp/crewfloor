import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql, TransactionSql } from 'postgres';
import { sql } from './db.js';

const directory = path.resolve(import.meta.dirname, '../migrations');

async function migrationFiles(direction: 'up' | 'down') {
  const pattern = new RegExp(`^(\\d{4})_[a-z0-9_]+\\.${direction}\\.sql$`);
  return (await readdir(directory))
    .map((file) => ({ file, match: pattern.exec(file) }))
    .filter((x) => x.match)
    .map((x) => ({ version: Number(x.match![1]), file: path.join(directory, x.file) }))
    .sort((a, b) => a.version - b.version);
}

async function appliedVersions(s: TransactionSql) {
  await s.unsafe(
    `CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());`,
  );
  return new Set((await s`SELECT version FROM schema_migrations`).map((r) => r.version as number));
}

/** Applies pending `up` files in order, in one transaction under the migration lock. */
export async function migrate(client: Sql = sql) {
  await client.begin(async (s) => {
    await s`SELECT pg_advisory_xact_lock(765431)`;
    const applied = await appliedVersions(s);
    for (const { version, file } of await migrationFiles('up')) {
      if (applied.has(version)) continue;
      await s.unsafe(await readFile(file, 'utf8'));
      await s`INSERT INTO schema_migrations(version) VALUES(${version})`;
    }
  });
}

/** Applies `down` files newest first until only versions <= `to` remain. Scratch databases only. */
export async function rollback(to: number, client: Sql = sql) {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Rollback is disabled when NODE_ENV=production');
  await client.begin(async (s) => {
    await s`SELECT pg_advisory_xact_lock(765431)`;
    const applied = await appliedVersions(s);
    for (const { version, file } of (await migrationFiles('down')).reverse()) {
      if (version <= to || !applied.has(version)) continue;
      await s.unsafe(await readFile(file, 'utf8'));
      await s`DELETE FROM schema_migrations WHERE version=${version}`;
    }
  });
}

if (process.argv[1]?.endsWith('migrate.ts')) {
  if (process.argv[2] === 'rollback') {
    const to = Number(process.argv[process.argv.indexOf('--to') + 1]);
    if (!process.argv.includes('--to') || !Number.isInteger(to) || to < 0)
      throw new Error('Usage: pnpm db:rollback --to <version>');
    await rollback(to);
    console.log(`Database rolled back to version ${to}`);
  } else {
    await migrate();
    console.log('Database migrations applied');
  }
  await sql.end();
}
