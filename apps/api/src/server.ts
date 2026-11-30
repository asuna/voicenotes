import { createDb } from '@voicenotes/db';
import { runMigrations } from '@voicenotes/db';
import { legacyMediaRoots, loadEnv } from './env.js';
import { createRedis, closeRedis } from './redis.js';
import { createPasswordHasher } from './argon2.js';
import { createCredentialCipher } from './lib/credential-crypto.js';
import { LocalMediaStore } from './lib/media/local-media-store.js';
import { createProcessingQueue } from '@voicenotes/queue';
import { buildApp } from './app.js';
import { mediaRootWarning } from './lib/media-root-check.js';
import { recordings } from '@voicenotes/db';
import { installProviderDebugSetting } from './lib/provider-call.js';
import { instanceProviderDebugSetting } from './modules/instance/instance.service.js';

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL);
const hasher = createPasswordHasher();
const cipher = createCredentialCipher(env.VN_CREDENTIAL_MASTER_KEYS);
const mediaStore = new LocalMediaStore(env.MEDIA_ROOT, legacyMediaRoots(env.VN_MEDIA_LEGACY_ROOTS));
const processingQueue = createProcessingQueue(env.REDIS_URL);

await runMigrations(db);

// Provider diagnostics follow the instance setting, so the ops page switch works
// without a restart; VN_DEBUG_PROVIDER stays the fallback when it is unset.
installProviderDebugSetting(() => instanceProviderDebugSetting(db));

// A media volume that is mounted but empty (or mounted somewhere else) makes
// every existing recording 404 while the app looks healthy — say so in the log.
try {
  const sample = await db.select({ key: recordings.storageKey }).from(recordings).limit(5);
  const warning = await mediaRootWarning(env.MEDIA_ROOT, legacyMediaRoots(env.VN_MEDIA_LEGACY_ROOTS), sample);
  if (warning) console.warn(JSON.stringify({ event: 'media_root_mismatch', message: warning }));
} catch {
  // A diagnostic must never block startup.
}

const app = await buildApp({ env, db, redis, hasher, cipher, mediaStore, processingQueue });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.log.info({ signal }, 'shutting down');
    app
      .close()
      .then(() => processingQueue.close())
      .then(() => closeRedis(redis))
      .then(() => {
        const client = (db as unknown as { $client: { end: () => Promise<void> } }).$client;
        return client.end();
      })
      .then(() => process.exit(0))
      .catch((error) => {
        app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      });
  });
}

await app.listen({ port: env.PORT, host: env.HOST });
