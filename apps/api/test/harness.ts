import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { RedisClient } from 'ioredis';
import {
  buildApp,
  createCredentialCipher,
  createPasswordHasher,
  createRedis,
  closeRedis,
  loadEnv,
  type AppDeps,
  type Env,
  type PasswordHasher,
} from '@voicenotes/api';
import {
  startMockGoogleServer,
  startMockProviderServer,
  type MockGoogleServer,
  type MockProviderServer,
} from '@voicenotes/testing';
import { LocalMediaStore } from '../src/lib/media/local-media-store.js';
import { createProcessingQueue, type ProcessingQueue } from '@voicenotes/queue';
import { createProcessingWorker } from '../src/modules/processing/worker-entry.js';
import { startBackendContainers, type BackendContainers } from '@voicenotes/testing';
import { ApiClient } from '@voicenotes/testing';

export interface ApiHarness extends BackendContainers {
  env: Env;
  app: FastifyInstance;
  redis: RedisClient;
  hasher: PasswordHasher;
  cipher: ReturnType<typeof createCredentialCipher>;
  mockProviders: MockProviderServer;
  mockGoogle: MockGoogleServer;
  mediaStore: LocalMediaStore;
  processingQueue: ProcessingQueue;
  processingWorker: ReturnType<typeof createProcessingWorker>;
  baseUrl: string;
  mediaRoot: string;
  newClient(): ApiClient;
  resetData(): Promise<void>;
  workspaceId(): Promise<string>;
  close: () => Promise<void>;
}

let harnessPromise: Promise<ApiHarness> | null = null;

/**
 * Boots the real API application (real Postgres, real Redis, real HTTP on an
 * ephemeral port, temp media root). One instance per test process; suites call
 * resetData() between tests for isolation.
 */
export function startApiHarness(): Promise<ApiHarness> {
  if (!harnessPromise) {
    harnessPromise = (async () => {
      const backend = await startBackendContainers();
      const mediaRoot = await mkdtemp(join(tmpdir(), 'vn-media-'));
      const env: Env = loadEnv({
        DATABASE_URL: backend.databaseUrl,
        REDIS_URL: backend.redisUrl,
        PORT: '0',
        HOST: '127.0.0.1',
        MEDIA_ROOT: mediaRoot,
        VN_COOKIE_SECURE: 'false',
        VN_TRUST_PROXY: 'false',
        NODE_ENV: 'test',
      });
      const redis = createRedis(backend.redisUrl);
      const hasher = createPasswordHasher();
      const cipher = createCredentialCipher('1:fn3zAEUw6AcVxzPOyuUrCa0NK444Qr6x5EZE9YHElIA=') // deterministic per run; test-only; // test-only key
      const mockProviders = await startMockProviderServer();
      const mockGoogle = await startMockGoogleServer();
      const mediaStore = new LocalMediaStore(mediaRoot);
      const processingQueue = createProcessingQueue(backend.redisUrl);
      const processingWorker = createProcessingWorker(
        { db: backend.db, mediaStore, cipher, processingQueue },
        backend.redisUrl,
      );
      const deps: AppDeps = {
        env,
        db: backend.db,
        redis,
        hasher,
        cipher,
        mediaStore,
        processingQueue,
        googleOAuthEndpoints: mockGoogle.endpoints,
      };
      const app = await buildApp(deps);
      await app.listen({ port: 0, host: '127.0.0.1' });
      const address = app.server.address();
      if (!address || typeof address === 'string') throw new Error('no address');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const close = async () => {
        await app.close();
        await processingWorker.close();
        await processingQueue.close();
        await closeRedis(redis);
        await mockGoogle.close();
        await mockProviders.close();
        await rm(mediaRoot, { recursive: true, force: true });
        await backend.stop();
        harnessPromise = null;
      };

      const harness: ApiHarness = {
        ...backend,
        env,
        app,
        redis,
        hasher,
        cipher,
        mockProviders,
        mockGoogle,
        mediaStore,
        processingQueue,
        processingWorker,
        baseUrl,
        mediaRoot,
        newClient: () => new ApiClient(baseUrl),
                workspaceId: async (): Promise<string> => {
          const rows = await backend.db.execute(sql`select id from workspaces limit 1`);
          return (rows[0] as { id: string }).id;
        },
        resetData: async () => {
          // Worker activity from a previous test can hold row locks; retry.
          for (let attempt = 0; ; attempt++) {
            try {
              await backend.db.execute(sql`truncate table
                auth_sessions, auth_identities, api_tokens, workspace_memberships, workspaces, users, instance_settings,
                provider_configs, recordings, voice_sessions, upload_sessions,
                processing_stages, processing_attempts, transcripts, speakers, transcript_segments
                cascade`);
              break;
            } catch (error) {
              if (attempt >= 5) throw error;
              await new Promise((resolve) => setTimeout(resolve, 400));
            }
          }
          await redis.flushdb();
        },
        close,
      };
      return harness;
    })();
  }
  return harnessPromise;
}
