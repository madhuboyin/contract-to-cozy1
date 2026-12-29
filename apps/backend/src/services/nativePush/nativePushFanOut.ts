// Mobile app Phase 0B: the one idempotent Expo fan-out every producer calls (immediate notifications in
// notification.service.ts, due radar decisions in the workers' radar delivery poller, refinance transitions in the
// workers' domain event job, and the native recovery poll). It persists one NativePushDelivery per eligible device
// (conflict-safe on sourceEventKey + device, so an existing outcome is never touched), then queues a job carrying only
// the delivery ID. A failed queue add leaves the PENDING row for the native poller.
//
// It never reads browser subscriptions, WEB_PUSH_DELIVERY_ENABLED or VAPID keys, and never writes NotificationDelivery.

import { prisma } from '../../lib/prisma';
import { logger } from '../../lib/logger';
import { resolvePropertyAccess } from '../propertyAccess.service';
import { areWorkerOutboundNotificationsEnabled } from '../../config/workerExecutionPolicy';
import { getNativePushQueue, NATIVE_PUSH_JOB_NAME } from '../JobQueue.service';
import {
  NATIVE_PUSH_CONSENT,
  NATIVE_PUSH_LOOKBACK_MS,
  REFINANCE_NATIVE_COOLDOWN_DAYS,
  consentCovers,
  decideNativeNotification,
  decideNativeRefinance,
  nativeTransportFlagOn,
  templateForCategory,
  type NativeDestination,
  type NativePushTemplateKey,
} from './nativePushPolicy';

export type NativeFanOutResult = { status: 'QUEUED'; created: number } | { status: 'SUPPRESSED'; reason: string };

export type NativeFanOutDeps = {
  db: any;
  enqueue: (nativePushDeliveryIds: string[]) => Promise<void>;
  hasPropertyAccess: (userId: string, propertyId: string) => Promise<boolean>;
  env: NodeJS.ProcessEnv;
  now: () => Date;
};

export async function enqueueNativePushJobs(ids: string[]): Promise<void> {
  for (const id of ids) {
    await getNativePushQueue().add(
      NATIVE_PUSH_JOB_NAME,
      { nativePushDeliveryId: id },
      { jobId: `native-${id}-a0`, removeOnComplete: true, removeOnFail: false },
    );
  }
}

export const defaultNativeFanOutDeps: NativeFanOutDeps = {
  db: prisma,
  enqueue: enqueueNativePushJobs,
  hasPropertyAccess: async (userId, propertyId) => Boolean(await resolvePropertyAccess(userId, propertyId)),
  env: process.env,
  now: () => new Date(),
};

function withDefaults(deps?: Partial<NativeFanOutDeps>): NativeFanOutDeps {
  return { ...defaultNativeFanOutDeps, ...deps };
}

export async function hasNativeConsent(db: any, userId: string, asOf: Date): Promise<boolean> {
  const consent = await db.notificationChannelConsent.findUnique({
    where: { userId_category_channel: { userId, category: NATIVE_PUSH_CONSENT.category, channel: NATIVE_PUSH_CONSENT.channel } },
    select: { consentedAt: true, revokedAt: true },
  });
  return consentCovers(consent, asOf);
}

/** Active Expo registrations that already existed at dueAt, on a platform whose transport is switched on. */
async function eligibleDevices(db: any, userId: string, dueAt: Date, env: NodeJS.ProcessEnv) {
  const devices = await db.pushDevice.findMany({
    where: { userId, clientFamily: 'MOBILE_NATIVE', disabledAt: null, registrationStartedAt: { not: null, lte: dueAt }, registrationRevision: { not: null } },
    select: { id: true, platform: true, registrationRevision: true },
  });
  return (devices as Array<{ id: string; platform: 'IOS' | 'ANDROID'; registrationRevision: number }>)
    .filter((device) => nativeTransportFlagOn(device.platform, env));
}

async function persistAndQueue(
  deps: NativeFanOutDeps,
  event: {
    sourceEventKey: string; notificationId: string | null; userId: string; propertyId: string | null;
    category: string; templateKey: NativePushTemplateKey; destination: NativeDestination; dueAt: Date;
  },
): Promise<NativeFanOutResult> {
  const now = deps.now();
  if (event.dueAt.getTime() > now.getTime()) return { status: 'SUPPRESSED', reason: 'NOT_DUE' };
  if (now.getTime() - event.dueAt.getTime() > NATIVE_PUSH_LOOKBACK_MS) return { status: 'SUPPRESSED', reason: 'EXPIRED' };
  if (!(await hasNativeConsent(deps.db, event.userId, event.dueAt))) return { status: 'SUPPRESSED', reason: 'NO_NATIVE_CONSENT' };
  const devices = await eligibleDevices(deps.db, event.userId, event.dueAt, deps.env);
  if (!devices.length) return { status: 'SUPPRESSED', reason: 'NO_ELIGIBLE_DEVICE' };
  if (event.propertyId && !(await deps.hasPropertyAccess(event.userId, event.propertyId))) {
    return { status: 'SUPPRESSED', reason: 'NO_PROPERTY_ACCESS' };
  }
  const created = await deps.db.nativePushDelivery.createMany({
    data: devices.map((device) => ({
      sourceEventKey: event.sourceEventKey,
      notificationId: event.notificationId,
      pushDeviceId: device.id,
      registrationRevision: device.registrationRevision,
      userId: event.userId,
      propertyId: event.propertyId,
      category: event.category,
      templateKey: event.templateKey,
      destination: event.destination,
      dueAt: event.dueAt,
      nextAttemptAt: now,
    })),
    skipDuplicates: true,
  });
  if (created.count > 0) {
    const fresh = await deps.db.nativePushDelivery.findMany({
      where: { sourceEventKey: event.sourceEventKey, pushDeviceId: { in: devices.map((d) => d.id) }, status: 'PENDING', attempts: 0 },
      select: { id: true },
    });
    try {
      await deps.enqueue(fresh.map((row: { id: string }) => row.id));
    } catch (error) {
      logger.warn({ err: error, sourceEventKey: event.sourceEventKey }, '[NATIVE-PUSH] Queue add failed; the native poller will pick the rows up');
    }
  }
  return { status: 'QUEUED', created: created.count };
}

/**
 * A notification created through NotificationService (not radar, which has its own schedule). Only non-routine
 * notifications are pushed, the user's PUSH preference for the category applies, and refinance is excluded (it has
 * its own Expo path). dueAt is the notification's creation time.
 */
export async function fanOutNativeNotification(
  input: { notificationId: string; userId: string; createdAt: Date; propertyId: string | null; category: string; urgency: string },
  partial?: Partial<NativeFanOutDeps>,
): Promise<NativeFanOutResult> {
  const deps = withDefaults(partial);
  const scopes = [input.propertyId ? `PROPERTY:${input.propertyId}` : null, 'GLOBAL'].filter(Boolean) as string[];
  const preferences = await deps.db.notificationPreference.findMany({
    where: { userId: input.userId, channel: 'PUSH', scopeKey: { in: scopes } },
    select: { scopeKey: true, category: true, enabled: true, cadence: true, quietStart: true, quietEnd: true, timezone: true, snoozedUntil: true },
  });
  const decision = decideNativeNotification({ ...input, preferences, now: deps.now() });
  if (!decision.eligible) return { status: 'SUPPRESSED', reason: decision.reason };
  return persistAndQueue(deps, {
    sourceEventKey: input.notificationId,
    notificationId: input.notificationId,
    userId: input.userId,
    propertyId: input.propertyId,
    category: input.category,
    templateKey: templateForCategory(input.category),
    destination: { v: 1, kind: 'ASK_HOME', propertyId: input.propertyId, notificationId: input.notificationId },
    dueAt: input.createdAt,
  });
}

/** A due radar decision. The radar policy already decided the timing; a deferred decision is never advanced. */
export async function fanOutNativeRadarDecision(
  decision: { userId: string; propertyId: string; notificationId: string | null; outcome: string; evaluatedAt: Date; deferredUntil: Date | null },
  partial?: Partial<NativeFanOutDeps>,
): Promise<NativeFanOutResult> {
  const deps = withDefaults(partial);
  if (!decision.notificationId) return { status: 'SUPPRESSED', reason: 'NO_NOTIFICATION' };
  let dueAt: Date;
  if (decision.outcome === 'immediate') dueAt = decision.evaluatedAt;
  else if (decision.outcome === 'deferred' && decision.deferredUntil) dueAt = decision.deferredUntil;
  else return { status: 'SUPPRESSED', reason: 'NOT_DELIVERABLE' };
  return persistAndQueue(deps, {
    sourceEventKey: decision.notificationId,
    notificationId: decision.notificationId,
    userId: decision.userId,
    propertyId: decision.propertyId,
    category: 'HOME_EVENT_RADAR',
    templateKey: 'HOME_ATTENTION',
    destination: { v: 1, kind: 'ASK_HOME', propertyId: decision.propertyId, notificationId: decision.notificationId },
    dueAt,
  });
}

export function refinanceSourceEventKey(domainEventId: string): string {
  return `refinance/${domainEventId}`;
}

/** Refinance's outbound gate for Expo: worker outbound notifications and refinance push alerts, never web push flags. */
export function nativeRefinanceOutboundEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return areWorkerOutboundNotificationsEnabled(env) && env.REFINANCE_PUSH_ALERTS_ENABLED === 'true';
}

/**
 * An Expo-only refinance transition (no Notification row). The caller supplies the same context the web decision
 * reads (owner, confidence, readiness) and the rollout decision; this applies the Expo preference, cooldown (native
 * history only, excluding this event) and consent. Source key refinance/<domainEventId>; dueAt is the event time.
 */
export async function fanOutNativeRefinance(
  input: {
    domainEventId: string; propertyId: string; snapshotId: string; ownerUserId: string; eventAt: Date;
    transitionType: 'OPEN' | 'UPDATE'; materialChangeReasons: string[];
    confidenceLevel: string | null; alertReadiness: string; rolloutAllowed: boolean;
  },
  partial?: Partial<NativeFanOutDeps>,
): Promise<NativeFanOutResult> {
  const deps = withDefaults(partial);
  if (!nativeRefinanceOutboundEnabled(deps.env)) return { status: 'SUPPRESSED', reason: 'DELIVERY_DISABLED' };
  if (!input.rolloutAllowed) return { status: 'SUPPRESSED', reason: 'ROLLOUT_DISABLED' };
  const sourceEventKey = refinanceSourceEventKey(input.domainEventId);
  const now = deps.now();
  const [preference, recent] = await Promise.all([
    deps.db.nativeRefinancePreference.findUnique({ where: { userId_propertyId: { userId: input.ownerUserId, propertyId: input.propertyId } } }),
    deps.db.nativePushDelivery.findFirst({
      where: {
        userId: input.ownerUserId, propertyId: input.propertyId, category: 'REFINANCE',
        status: { in: ['PENDING', 'CLAIMED', 'SENT'] },
        sourceEventKey: { not: sourceEventKey },
        createdAt: { gte: new Date(now.getTime() - REFINANCE_NATIVE_COOLDOWN_DAYS * 86_400_000) },
      },
      select: { id: true },
    }),
  ]);
  const decision = decideNativeRefinance({
    preference,
    eventAt: input.eventAt,
    alertReadiness: input.alertReadiness,
    confidenceLevel: input.confidenceLevel,
    recentNativeAlert: Boolean(recent),
    transitionType: input.transitionType,
    materialChangeReasons: input.materialChangeReasons,
    now,
  });
  if (!decision.eligible) return { status: 'SUPPRESSED', reason: decision.reason };
  return persistAndQueue(deps, {
    sourceEventKey,
    notificationId: null,
    userId: input.ownerUserId,
    propertyId: input.propertyId,
    category: 'REFINANCE',
    templateKey: 'REFINANCE_UPDATE',
    destination: { v: 1, kind: 'REFINANCE_WORKSPACE', propertyId: input.propertyId, sourceRef: input.snapshotId },
    dueAt: input.eventAt,
  });
}
