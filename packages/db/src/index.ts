import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import * as schema from './schema.js';

export type Db = PostgresJsDatabase<typeof schema>;
export * from './schema.js';
export * from './sessions.js';
export * from './upload-lifecycle.js';
export { LocalMediaStore } from './local-media-store.js';

const here = dirname(fileURLToPath(import.meta.url));

export function migrationsFolder(): string {
  const candidates = [
    join(here, '../drizzle'),
    join(here, '../../../drizzle'),
    process.env.VN_MIGRATIONS_DIR ?? '',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'meta'))) return candidate;
  }
  throw new Error(`migrations folder not found (looked in ${candidates.join(', ')})`);
}

export function createDbClient(databaseUrl: string) {
  return postgres(databaseUrl, { max: 10, idle_timeout: 20 });
}

export function createDb(databaseUrl: string): Db {
  return drizzle(createDbClient(databaseUrl), { schema });
}

export async function closeDb(db: Db): Promise<void> {
  await (db as Db & { $client: ReturnType<typeof createDbClient> }).$client.end();
}

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsFolder() });
}
