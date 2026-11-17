import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { createDb, runMigrations, type Db } from '@voicenotes/db';

export interface BackendContainers {
  databaseUrl: string;
  redisUrl: string;
  db: Db;
  /** The raw container for exec-based backup/restore tooling (pg_dump etc.). */
  pgContainer: StartedPostgreSqlContainer;
  stop: () => Promise<void>;
}

let shared: Promise<BackendContainers> | null = null;

/**
 * Real PostgreSQL + Redis on random ports. Module-level singleton so a test
 * process boots the containers once; suites reset data between tests.
 */
export function startBackendContainers(): Promise<BackendContainers> {
  if (!shared) {
    shared = (async () => {
      const [pg, redisC] = await Promise.all([
        // pgvector image (same PostgreSQL 17 major) so Workspace Ask AI's
        // optional vector retrieval has the extension available in tests.
        new PostgreSqlContainer('pgvector/pgvector:pg17').start(),
        new RedisContainer('redis:7-alpine').start(),
      ]);
      const databaseUrl = pg.getConnectionUri();
      const db = createDb(databaseUrl);
      await runMigrations(db);
      const stop = async () => {
        const client = (db as unknown as { $client: { end: () => Promise<void> } }).$client;
        await client.end().catch(() => undefined);
        await Promise.all([pg.stop(), redisC.stop()]).catch(() => undefined);
        shared = null;
      };
      return { databaseUrl, redisUrl: redisC.getConnectionUrl(), db, pgContainer: pg, stop };
    })();
  }
  return shared;
}

export type { StartedPostgreSqlContainer, StartedRedisContainer };
