import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { config } from './config.js';
import * as schema from './schema.js';
export const sql = postgres(config.databaseUrl, { max: 10 });
const ormClient = postgres(config.databaseUrl, { max: 10 });
export const db = drizzle(ormClient, { schema });
export async function closeDatabase() {
  await Promise.all([sql.end(), ormClient.end()]);
}
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
