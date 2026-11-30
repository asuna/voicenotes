import { createServer } from 'node:http';
import { sql } from 'drizzle-orm';
import type { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  createDb,
  LocalMediaStore,
  pruneExpiredSessions,
  pruneExpiredUploadSessions,
} from '@voicenotes/db';
import { pruneNotePreviews, runLifecycleSweep } from '@voicenotes/api/processing';
import { createProcessingQueue } from '@voicenotes/queue';
import { recoverOrphanedStages, recoverStalledAttempts } from '@voicenotes/api/processing';
import { createProcessingWorker } from '@voicenotes/api/processing';
import {
  createCredentialCipher,
  installProviderDebugSetting,
  instanceProviderDebugSetting,
  pruneRequestLogs,
} from '@voicenotes/api';

const REDIS_URL = process.env.REDIS_URL;
const DATABASE_URL = process.env.DATABASE_URL;
const PORT = Number(process.env.WORKER_PORT ?? 8082);
if (!REDIS_URL || !DATABASE_URL) {
  console.error('REDIS_URL and DATABASE_URL are required');
  process.exit(1);
}

/** Ops request-log retention; mirrors VN_REQUEST_LOG_RETENTION_DAYS (default 7). */
const REQUEST_LOG_RETENTION_DAYS = Number(process.env.VN_REQUEST_LOG_RETENTION_DAYS ?? 7);

const connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const db = createDb(DATABASE_URL);
// Provider diagnostics follow the instance setting, so the ops page switch
// reaches this process too without a restart; VN_DEBUG_PROVIDER is the fallback.
installProviderDebugSetting(() => instanceProviderDebugSetting(db));
// Same legacy fallback as the API: a recording may still live in the previous
// release's media volume until an operator re-links it.
const mediaStore = new LocalMediaStore(
  process.env.MEDIA_ROOT ?? '/data/media',
  (process.env.VN_MEDIA_LEGACY_ROOTS ?? '')
    .split(',')
    .map((root) => root.trim())
    .filter(Boolean),
);
const cipher = createCredentialCipher(process.env.VN_CREDENTIAL_MASTER_KEYS);

const processingQueue = createProcessingQueue(REDIS_URL);
const processingWorker: Worker = createProcessingWorker(
  { db, mediaStore, cipher, processingQueue },
  REDIS_URL,
);

processingWorker.on('failed', (job, error) => {
  console.error(
    JSON.stringify({ event: 'processing_job_failed', id: job?.id, error: error.message }),
  );
});

// Housekeeping: expired sessions and stale upload sessions are pruned.
const HOUSEKEEPING_INTERVAL_MS = 60 * 60 * 1000;
const housekeeping = setInterval(() => {
  pruneExpiredSessions(db).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'housekeeping_failed', error: String(error) }));
  });
  pruneExpiredUploadSessions(db, mediaStore).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'upload_housekeeping_failed', error: String(error) }));
  });
  pruneNotePreviews(db).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'preview_housekeeping_failed', error: String(error) }));
  });
  pruneRequestLogs(db, REQUEST_LOG_RETENTION_DAYS).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'request_log_prune_failed', error: String(error) }));
  });
  runLifecycleSweep({ db, mediaStore }).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'lifecycle_sweep_failed', error: String(error) }));
  });
}, HOUSEKEEPING_INTERVAL_MS);

// Stalled-attempt recovery: expired leases return stages to the queue, and
// stages nobody is working on are failed so sessions stop claiming to run.
const RECOVERY_INTERVAL_MS = 30 * 1000;
const recovery = setInterval(() => {
  recoverStalledAttempts({ db, mediaStore, cipher, processingQueue }).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'recovery_failed', error: String(error) }));
  });
  recoverOrphanedStages(db).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'orphan_sweep_failed', error: String(error) }));
  });
}, RECOVERY_INTERVAL_MS);

const server = createServer((request, response) => {
  const url = request.url ?? '';
  if (url.startsWith('/health/live')) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }
  if (url.startsWith('/health/ready')) {
    Promise.all([connection.ping(), db.execute(sql`select 1`)])
      .then(() => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', checks: { redis: true, database: true } }));
      })
      .catch(() => {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'degraded' }));
      });
    return;
  }
  response.writeHead(404);
  response.end();
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(JSON.stringify({ event: 'worker_listening', port: PORT }));
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ event: 'worker_shutdown', signal }));
  clearInterval(housekeeping);
  clearInterval(recovery);
  await processingQueue.close();
  await processingWorker.close();
  connection.disconnect();
  const client = (db as unknown as { $client: { end: () => Promise<void> } }).$client;
  await client.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
