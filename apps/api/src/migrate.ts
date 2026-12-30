import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql, TransactionSql } from 'postgres';
import { sql } from './db.js';
import { installedExtensions, type LoadedApiExtension } from './extensions.js';

const coreDirectory = path.resolve(import.meta.dirname, '../migrations');

async function migrationFiles(direction: 'up' | 'down', directory = coreDirectory) {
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

/** An extension's own schema (#17); ids hold no underscore, so two ids never share one. */
export const extensionSchema = (id: string) => `ext_${id.replaceAll('-', '_')}`;

/**
 * Applies an extension's pending files in its own schema, which also records them, so its numbers
 * never meet core's and dropping the schema removes every trace of it.
 */
async function migrateExtension(s: TransactionSql, { manifest, migrations }: LoadedApiExtension) {
  if (!migrations) return;
  const schema = extensionSchema(manifest.id);
  await s`CREATE SCHEMA IF NOT EXISTS ${s(schema)}`;
  // Unqualified names in its files: created in its schema, found there first and then in core's.
  await s`SELECT set_config('search_path', ${`${schema},public`}, true)`;
  await s`CREATE TABLE IF NOT EXISTS ${s(schema)}.extension_migrations(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = await s`SELECT version FROM ${s(schema)}.extension_migrations`;
  const applied = new Set(done.map((r) => r.version as number));
  for (const { version, file } of await migrationFiles('up', migrations)) {
    if (applied.has(version)) continue;
    try {
      await s.unsafe(await readFile(file, 'utf8'));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`Extension ${manifest.id}, ${path.basename(file)}: ${why}`, { cause: e });
    }
    await s`INSERT INTO ${s(schema)}.extension_migrations(version) VALUES(${version})`;
  }
}

/**
 * Applies pending `up` files in order, core's first and then each extension's, in one transaction
 * under the migration lock: a failing file leaves the database as it was and stops the start.
 */
export async function migrate(client: Sql = sql, extensions = installedExtensions()) {
  await client.begin(async (s) => {
    await s`SELECT pg_advisory_xact_lock(765431)`;
    const applied = await appliedVersions(s);
    for (const { version, file } of await migrationFiles('up')) {
      if (applied.has(version)) continue;
      await s.unsafe(await readFile(file, 'utf8'));
      await s`INSERT INTO schema_migrations(version) VALUES(${version})`;
    }
    for (const extension of extensions) await migrateExtension(s, extension);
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
