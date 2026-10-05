import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import {
  buildApp,
  createCredentialCipher,
  createPasswordHasher,
  createRedis,
  closeRedis,
  loadEnv,
  type AppDeps,
} from '@voicenotes/api';
import { startMockProviderServer } from '@voicenotes/testing';
import { LocalMediaStore } from '../apps/api/src/lib/media/local-media-store.js';
import { startBackendContainers } from '@voicenotes/testing';

interface Stack {
  apiBaseUrl: string;
  webBaseUrl: string;
  resetData: () => Promise<void>;
  teardown: () => Promise<void>;
}

let stackPromise: Promise<Stack> | null = null;

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`server at ${url} did not become ready`);
}

/**
 * Boots the deployed-app stack for the main test seam: real Postgres + Redis
 * containers, the real API on an ephemeral port, and the production Next.js
 * server proxying /api to it.
 */
export async function bootStack(): Promise<Stack> {
  if (!stackPromise) {
    stackPromise = (async () => {
      const backend = await startBackendContainers();
      const mediaRoot = await mkdtemp(join(tmpdir(), 'vn-e2e-media-'));
      const env = loadEnv({
        DATABASE_URL: backend.databaseUrl,
        REDIS_URL: backend.redisUrl,
        PORT: '0',
        HOST: '127.0.0.1',
        MEDIA_ROOT: mediaRoot,
        VN_COOKIE_SECURE: 'false',
        VN_TRUST_PROXY: 'false',
        NODE_ENV: 'test',
        VN_UPLOAD_CHUNK_BYTES: String(16 * 1024),
      });
      const redis = createRedis(backend.redisUrl);
      const e2eKey = Buffer.from('e2e-e2e-e2e-e2e-e2e-e2e-e2e-e2e!', 'utf8').toString('base64');
      const cipher = createCredentialCipher(`1:${e2eKey}`);
      const mockProviders = await startMockProviderServer();
      const mediaStore = new LocalMediaStore(mediaRoot);
      const deps: AppDeps = {
        env,
        db: backend.db,
        redis,
        hasher: createPasswordHasher(),
        cipher,
        mediaStore,
      };
      const app = await buildApp(deps);
      await app.listen({ port: 0, host: '127.0.0.1' });
      const apiAddress = app.server.address();
      if (!apiAddress || typeof apiAddress === 'string') throw new Error('no api address');
      const apiBaseUrl = `http://127.0.0.1:${apiAddress.port}`;

      // Production build of the web module, served with runtime proxy config.
      const webPort = 4173;
      const exec = async (args: string[]) => {
        await new Promise<void>((resolve, reject) => {
          const child = spawn('pnpm', args, {
            cwd: join(import.meta.dirname, '..'),
            stdio: 'inherit',
            env: { ...process.env, API_INTERNAL_URL: apiBaseUrl },
            shell: false,
          });
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`pnpm ${args.join(' ')} exited ${code}`))));
        });
      };
      await exec(['--filter', '@voicenotes/web', 'build']);

      const webLog: string[] = [];
      const webBin = join(import.meta.dirname, '../apps/web/node_modules/next/dist/bin/next');
      const web = spawn(process.execPath, [webBin, 'start', '-p', String(webPort), '-H', '127.0.0.1'], {
        cwd: join(import.meta.dirname, '../apps/web'),
        env: { ...process.env, API_INTERNAL_URL: apiBaseUrl },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      web.stdout?.on('data', (chunk) => webLog.push(String(chunk)));
      web.stderr?.on('data', (chunk) => webLog.push(String(chunk)));
      const webBaseUrl = `http://127.0.0.1:${webPort}`;
      try {
        await waitForHttp(`${webBaseUrl}/login`, 60_000);
      } catch (error) {
        console.error('web server log tail:', webLog.slice(-40).join(''));
        throw error;
      }

      const resetData = async () => {
        await backend.db.execute(sql`truncate table
          auth_sessions, auth_identities, workspace_memberships, workspaces, users, instance_settings,
          provider_configs, recordings, voice_sessions, upload_sessions
          cascade`);
        await redis.flushdb();
      };

      const teardown = async () => {
        web.kill('SIGTERM');
        await app.close().catch(() => undefined);
        await closeRedis(redis).catch(() => undefined);
        await mockProviders.close().catch(() => undefined);
        await rm(mediaRoot, { recursive: true, force: true }).catch(() => undefined);
        await backend.stop().catch(() => undefined);
        stackPromise = null;
      };

      // Diagnostics for CI failures.
      await writeFile(join(tmpdir(), 'vn-e2e-urls.json'), JSON.stringify({ apiBaseUrl, webBaseUrl }));
      process.env.VN_E2E_MOCK_PROVIDERS_URL = mockProviders.baseUrl;
      return { apiBaseUrl, webBaseUrl, resetData, teardown };
    })();
  }
  return stackPromise;
}

export type { Stack, ChildProcess };
