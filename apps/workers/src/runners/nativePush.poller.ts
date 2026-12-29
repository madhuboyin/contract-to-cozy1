// apps/workers/src/runners/nativePush.poller.ts
//
// Mobile app Phase 0B: the native (Expo) push poller. Every five minutes, while at least one native transport is
// enabled:
//
// 1. Repair missed fan-out over a rolling 24-hour lookback, paging by ID: immediate (non-routine, non-dry-run)
//    notifications, due radar decisions, and refinance OPEN/UPDATE domain events. Each candidate goes through the same
//    idempotent fan-out the producers call, which rechecks consent, registration, access and policy and inserts only
//    missing event/device pairs. Existing rows are never changed here.
// 2. Replay: queue PENDING rows whose immediate queue add may have failed, FAILED rows whose retry is due and CLAIMED
//    rows whose claim expired. The job claims atomically, so a duplicate job is harmless.
//
// Neither step reads or writes NotificationDelivery; the legacy pollers never select native rows.

import { Queue } from 'bullmq';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { DEFAULT_JOB_RETENTION } from '@worker-shared/config/queueDefaults';
import { NATIVE_PUSH_JOB_NAME, NATIVE_PUSH_QUEUE_NAME } from '@worker-shared/services/JobQueue.service';
import {
  NATIVE_PUSH_CLAIM_TTL_MS,
  NATIVE_PUSH_LOOKBACK_MS,
  NATIVE_PUSH_MAX_ATTEMPTS,
  NATIVE_PUSH_POLL_INTERVAL_MS,
} from '@worker-shared/services/nativePush/nativePushPolicy';
import {
  fanOutNativeNotification,
  fanOutNativeRadarDecision,
  type NativeFanOutDeps,
} from '@worker-shared/services/nativePush/nativePushFanOut';
import { processNativeRefinanceTransition } from '../jobs/refinanceTransitionAlert.job';
import { isApnsDeliveryEnabled } from '../lib/apnsClient';
import { isFcmDeliveryEnabled } from '../lib/fcmClient';

const PAGE_SIZE = 100;

export type NativePushTickResult = {
  skipped?: 'TRANSPORTS_DISABLED';
  notifications: number;
  radarDecisions: number;
  refinanceEvents: number;
  queued: number;
  replayed: number;
  scanErrors: number;
};

export interface NativePushTickDeps {
  db: any;
  now: () => Date;
  transportsEnabled: () => boolean;
  enqueue: (id: string, jobId: string) => Promise<void>;
  fanOutNotification: typeof fanOutNativeNotification;
  fanOutRadar: typeof fanOutNativeRadarDecision;
  refinance: typeof processNativeRefinanceTransition;
  fanOutDeps?: Partial<NativeFanOutDeps>;
}

async function pageAll<T extends { id: string }>(fetchPage: (cursor: string | null) => Promise<T[]>, each: (row: T) => Promise<void>) {
  let cursor: string | null = null;
  for (;;) {
    const rows = await fetchPage(cursor);
    for (const row of rows) await each(row);
    if (rows.length < PAGE_SIZE) return;
    cursor = rows[rows.length - 1].id;
  }
}

function page(cursor: string | null) {
  return { take: PAGE_SIZE, orderBy: { id: 'asc' as const }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) };
}

export async function nativePushTick(deps: NativePushTickDeps): Promise<NativePushTickResult> {
  const result: NativePushTickResult = { notifications: 0, radarDecisions: 0, refinanceEvents: 0, queued: 0, replayed: 0, scanErrors: 0 };
  if (!deps.transportsEnabled()) return { ...result, skipped: 'TRANSPORTS_DISABLED' };
  const now = deps.now();
  const since = new Date(now.getTime() - NATIVE_PUSH_LOOKBACK_MS);
  const counted = (key: 'notifications' | 'radarDecisions' | 'refinanceEvents') => (outcome: { status: string; created?: number }) => {
    result[key] += 1;
    if (outcome.status === 'QUEUED') result.queued += outcome.created ?? 0;
  };
  const scan = async (label: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      result.scanErrors += 1;
      logger.error({ err: error, scan: label }, '[NATIVE-PUSH] Recovery scan failed');
    }
  };

  await scan('notifications', () => pageAll(
    (cursor) => deps.db.notification.findMany({
      where: {
        createdAt: { gte: since, lte: now },
        type: { not: 'HOME_EVENT_RADAR_ALERT' },
        metadata: { path: ['priority'], equals: 'HIGH' },
      },
      select: { id: true, userId: true, createdAt: true, metadata: true },
      ...page(cursor),
    }),
    async (row: any) => {
      // Dry-run notifications are checked here, not in SQL: NOT(json path = true) is NULL when the key is absent,
      // which would exclude every ordinary notification.
      if (row.metadata?.outboundSuppressed === true) return;
      const policy = row.metadata?.notificationPolicy ?? {};
      if (typeof policy.category !== 'string' || typeof policy.urgency !== 'string') return;
      counted('notifications')(await deps.fanOutNotification({
        notificationId: row.id,
        userId: row.userId,
        createdAt: row.createdAt,
        propertyId: typeof row.metadata?.propertyId === 'string' ? row.metadata.propertyId : null,
        category: policy.category,
        urgency: policy.urgency,
      }, deps.fanOutDeps));
    },
  ));

  await scan('radar', () => pageAll(
    (cursor) => deps.db.propertyRadarNotificationDecision.findMany({
      where: {
        notificationId: { not: null },
        OR: [
          { outcome: 'immediate', evaluatedAt: { gte: since, lte: now } },
          { outcome: 'deferred', deferredUntil: { gte: since, lte: now } },
        ],
      },
      select: { id: true, userId: true, propertyId: true, notificationId: true, outcome: true, evaluatedAt: true, deferredUntil: true },
      ...page(cursor),
    }),
    async (row: any) => counted('radarDecisions')(await deps.fanOutRadar(row, deps.fanOutDeps)),
  ));

  await scan('refinance', () => pageAll(
    (cursor) => deps.db.domainEvent.findMany({
      where: { type: { in: ['REFINANCE_OPPORTUNITY_OPENED', 'REFINANCE_OPPORTUNITY_UPDATED'] }, status: 'PROCESSED', createdAt: { gte: since, lte: now } },
      select: { id: true, type: true, propertyId: true, payload: true, createdAt: true },
      ...page(cursor),
    }),
    async (ev: any) => {
      const propertyId = ev.propertyId ?? ev.payload?.propertyId;
      const snapshotId = ev.payload?.snapshotId;
      const transitionType = ev.type === 'REFINANCE_OPPORTUNITY_OPENED' ? 'OPEN' : 'UPDATE';
      // Only a validated transition event maps to a destination; anything ambiguous is skipped.
      if (typeof propertyId !== 'string' || typeof snapshotId !== 'string' || ev.payload?.transitionType !== transitionType) return;
      counted('refinanceEvents')(await deps.refinance({
        domainEventId: ev.id,
        propertyId,
        snapshotId,
        transitionType,
        materialChangeReasons: Array.isArray(ev.payload?.materialChangeReasons) ? ev.payload.materialChangeReasons : [],
        eventAt: ev.createdAt,
      }));
    },
  ));

  await scan('replay', async () => {
    const rows = await deps.db.nativePushDelivery.findMany({
      where: {
        OR: [
          { status: 'PENDING', nextAttemptAt: { lte: new Date(now.getTime() - 60_000) } },
          { status: 'FAILED', attempts: { lt: NATIVE_PUSH_MAX_ATTEMPTS }, nextAttemptAt: { lte: now } },
          { status: 'CLAIMED', claimedAt: { lt: new Date(now.getTime() - NATIVE_PUSH_CLAIM_TTL_MS) } },
        ],
      },
      select: { id: true },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    const bucket = Math.floor(now.getTime() / NATIVE_PUSH_POLL_INTERVAL_MS);
    for (const row of rows) {
      try {
        await deps.enqueue(row.id, `native-${row.id}-r${bucket}`);
        result.replayed += 1;
      } catch (error) {
        logger.warn({ err: error, nativePushDeliveryId: row.id }, '[NATIVE-PUSH] Replay queue add failed; next tick retries');
      }
    }
  });

  return result;
}

export function startNativePushPoller(options: { redisConnection: any; intervalMs?: number }): () => void {
  const intervalMs = options.intervalMs ?? NATIVE_PUSH_POLL_INTERVAL_MS;
  const queue = new Queue(NATIVE_PUSH_QUEUE_NAME, { connection: options.redisConnection, defaultJobOptions: DEFAULT_JOB_RETENTION });
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const run = async () => {
    if (stopped) return;
    try {
      const result = await nativePushTick({
        db: prisma,
        now: () => new Date(),
        transportsEnabled: () => isApnsDeliveryEnabled() || isFcmDeliveryEnabled(),
        enqueue: async (id, jobId) => {
          await queue.add(NATIVE_PUSH_JOB_NAME, { nativePushDeliveryId: id }, { jobId, removeOnComplete: true, removeOnFail: false });
        },
        fanOutNotification: fanOutNativeNotification,
        fanOutRadar: fanOutNativeRadarDecision,
        refinance: processNativeRefinanceTransition,
      });
      if (!result.skipped && (result.queued || result.replayed || result.scanErrors)) {
        logger.info(result, '[NATIVE-PUSH] Poll completed');
      }
    } catch (error) {
      logger.error({ err: error }, '[NATIVE-PUSH] Poll failed');
    } finally {
      if (!stopped) timer = setTimeout(run, intervalMs);
    }
  };
  void run();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    void queue.close();
  };
}
