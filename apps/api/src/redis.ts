import { Redis } from 'ioredis';

export type RedisClient = Redis;

export function createRedis(url: string): RedisClient {
  const client = new Redis(url, {
    maxRetriesPerRequest: 2,
    lazyConnect: false,
  });
  return client;
}

export async function closeRedis(client: RedisClient): Promise<void> {
  client.disconnect();
}
