/**
 * Queue topology. Queue state in Redis is never the source of truth for
 * business outcomes — persisted Processing Stages are; the queue only carries
 * work hints.
 */
export const QUEUES = {
  processing: 'processing',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface ProcessingJobData {
  /** Stable idempotency key: retrying or re-delivering the same job is a no-op. */
  idempotencyKey: string;
  voiceSessionId: string;
  processingStageId: string;
  stage: 'transcription' | 'summary';
}

export type QueueJobMap = {
  processing: ProcessingJobData;
};
