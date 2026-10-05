import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { checkMediaRootWritable } from '../../lib/media-root.js';
import type { AppDeps } from '../../app-deps.js';

export function registerHealthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/health/live', async () => ({ status: 'ok' }));

  app.get('/health/ready', async (_request, reply) => {
    const checks = {
      database: false,
      redis: false,
      mediaStore: false,
    };

    try {
      await deps.db.execute(sql`select 1`);
      checks.database = true;
    } catch {
      checks.database = false;
    }

    try {
      checks.redis = (await deps.redis.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }

    checks.mediaStore = await checkMediaRootWritable(deps.env.MEDIA_ROOT);

    const healthy = checks.database && checks.redis && checks.mediaStore;
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'degraded', checks });
  });
}
