import { createServer } from 'node:http';
import { sql } from 'drizzle-orm';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  createDb,
  LocalMediaStore,
  pruneExpiredSessions,
  pruneExpiredUploadSessions,
} from '@voicenotes/db';
import { QUEUES, type ProcessingJobData } from '@voicenotes/queue';

const REDIS_URL = process.env.REDIS_URL;
const DATABASE_URL = process.env.DATABASE_URL;
const PORT = Number(process.env.WORKER_PORT ?? 8082);
if (!REDIS_URL || !DATABASE_URL) {
  console.error('REDIS_URL and DATABASE_URL are required');
  process.exit(1);
}

const connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const db = createDb(DATABASE_URL);
const mediaStore = new LocalMediaStore(process.env.MEDIA_ROOT ?? '/data/media');

let healthy = false;

/**
 * Processing jobs. Ticket 05 introduces the real stage executor; until then
 * the worker proves queue plumbing end to end. Queue state is only a hint —
 * persisted Processing Stages remain the recovery source of truth.
 */
const processingWorker = new Worker<ProcessingJobData>(
  QUEUES.processing,
  async (job) => {
    console.log(JSON.stringify({ event: 'processing_job_received', id: job.id, stage: job.data.stage }));
    return { acknowledged: true };
  },
  { connection, concurrency: 2 },
);

processingWorker.on('failed', (job, error) => {
  console.error(JSON.stringify({ event: 'processing_job_failed', id: job?.id, error: error.message }));
});

// Session housekeeping: expired sessions are pruned on a fixed interval.
const HOUSEKEEPING_INTERVAL_MS = 6 * 60 * 60 * 1000;
const housekeeping = setInterval(() => {
  pruneExpiredSessions(db).catch((error) => {
    console.error(JSON.stringify({ event: 'housekeeping_failed', error: String(error) }));
  });
  pruneExpiredUploadSessions(db, mediaStore).catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'upload_housekeeping_failed', error: String(error) }));
  });
}, HOUSEKEEPING_INTERVAL_MS);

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
        healthy = true;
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
  healthy = true;
  console.log(JSON.stringify({ event: 'worker_listening', port: PORT }));
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ event: 'worker_shutdown', signal }));
  clearInterval(housekeeping);
  await processingWorker.close();
  connection.disconnect();
  const client = (db as unknown as { $client: { end: () => Promise<void> } }).$client;
  await client.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
