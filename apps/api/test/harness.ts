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
import { startMockProviderServer, type MockProviderServer } from '@voicenotes/testing';
import { LocalMediaStore } from '../src/lib/media/local-media-store.js';
import { startBackendContainers, type BackendContainers } from '@voicenotes/testing';
import { ApiClient } from '@voicenotes/testing';

export interface ApiHarness extends BackendContainers {
  env: Env;
  app: FastifyInstance;
  redis: RedisClient;
  hasher: PasswordHasher;
  cipher: ReturnType<typeof createCredentialCipher>;
  mockProviders: MockProviderServer;
  mediaStore: LocalMediaStore;
  baseUrl: string;
  mediaRoot: string;
  newClient(): ApiClient;
  resetData(): Promise<void>;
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
      const mediaStore = new LocalMediaStore(mediaRoot);
      const deps: AppDeps = { env, db: backend.db, redis, hasher, cipher, mediaStore };
      const app = await buildApp(deps);
      await app.listen({ port: 0, host: '127.0.0.1' });
      const address = app.server.address();
      if (!address || typeof address === 'string') throw new Error('no address');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const close = async () => {
        await app.close();
        await closeRedis(redis);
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
        mediaStore,
        baseUrl,
        mediaRoot,
        newClient: () => new ApiClient(baseUrl),
        resetData: async () => {
          await backend.db.execute(sql`truncate table
            auth_sessions, auth_identities, workspace_memberships, workspaces, users, instance_settings,
            provider_configs, recordings, voice_sessions, upload_sessions
            cascade`);
          await redis.flushdb();
        },
        close,
      };
      return harness;
    })();
  }
  return harnessPromise;
}
