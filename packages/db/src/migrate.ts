import { createDb, runMigrations } from './index.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

// Migrations run as a single explicit task; concurrent execution is not supported.
const db = createDb(databaseUrl);
try {
  await runMigrations(db);
  console.log('migrations applied');
} finally {
  const client = (db as unknown as { $client: { end: () => Promise<void> } }).$client;
  await client.end();
}
