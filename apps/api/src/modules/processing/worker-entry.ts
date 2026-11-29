import { Worker } from 'bullmq';
import { runLifecycleSweep } from '../lifecycle/lifecycle.routes.js';
export { runLifecycleSweep };
import type { ProcessingJobData } from '@voicenotes/queue';
import { executeProcessingJob, type StageExecutionDeps } from './processing.service.js';

/**
 * The worker deploy unit runs this loop; test harnesses boot the same executor
 * so the full-app seam exercises the real queue path.
 */
export function createProcessingWorker(
  deps: StageExecutionDeps,
  redisUrl: string,
): Worker<ProcessingJobData> {
  return new Worker<ProcessingJobData>(
    'processing',
    async (job) => {
      await executeProcessingJob(deps, job.data);
    },
    { connection: { url: redisUrl, maxRetriesPerRequest: null }, concurrency: 2 },
  );
}

export {
  executeProcessingJob,
  recoverStalledAttempts,
  recoverOrphanedStages,
  pruneNotePreviews,
} from './processing.service.js';
export { ensureTranscriptionStage, enqueueTranscriptionStage, enqueueSummaryStage } from './processing.service.js';
