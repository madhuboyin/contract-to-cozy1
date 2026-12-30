// Stub: JobQueue.service — worker build only
//
// This stub lets the TypeScript compiler resolve the import without pulling in
// the full backend JobQueueService (which itself imports RiskAssessmentService,
// creating a circular dependency). Named queue exports that are actually invoked
// at runtime (e.g. getPermitFetchQueue) use null-casts; callers that enqueue jobs
// should go through the worker's own queue references instead.
//
// W4: the real JobQueue.service.ts now exposes lazy getter functions
// (getPropertyIntelligenceQueue(), getPermitFetchQueue(), etc. — see
// apps/backend/src/lib/queuePort.ts) instead of eager `export const xQueue`
// singletons. Mirrored here as functions returning the same null-cast, for
// exact type/shape parity with the real module.
import { Queue } from 'bullmq';

const nullQueue: Queue = null as unknown as Queue;

const rawDb = process.env.REDIS_DB || '0';
const redisDb = /^\d+$/.test(rawDb) ? parseInt(rawDb, 10) : 0;

// Used by diyAiGuide.service.ts and getNativePushQueue() to create Queue instances at runtime.
export const connection = {
  host: process.env.REDIS_HOST || 'redis',
  port: Number(process.env.REDIS_PORT || 6379),
  password: process.env.REDIS_PASSWORD,
  db: redisDb,
};

export const NATIVE_PUSH_QUEUE_NAME = 'native-push-queue';
export const NATIVE_PUSH_JOB_NAME = 'SEND_NATIVE_PUSH';

let nativePushQueue: Queue | null = null;
export const getNativePushQueue = (): Queue => {
  if (!nativePushQueue) {
    nativePushQueue = new Queue(NATIVE_PUSH_QUEUE_NAME, { connection });
  }
  return nativePushQueue;
};

export const getPropertyIntelligenceQueue = (): Queue => nullQueue;
export const getPermitFetchQueue = (): Queue => nullQueue;
export const getDetectUnpermittedWorkQueue = (): Queue => nullQueue;
export const getRenovationEvaluationQueue = (): Queue => nullQueue;

const JobQueueService = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  addJob: async (..._args: unknown[]): Promise<void> => undefined,
};

export default JobQueueService;
