import { Queue, type ConnectionOptions } from 'bullmq';
import type { ProcessingJobData } from './index.js';

export type ProcessingQueue = Queue<ProcessingJobData>;

/** BullMQ needs its own connection with unlimited retries per request. */
export function createProcessingQueue(redisUrl: string): ProcessingQueue {
  return new Queue<ProcessingJobData>('processing', {
    connection: { url: redisUrl, maxRetriesPerRequest: null } as ConnectionOptions,
  });
}
