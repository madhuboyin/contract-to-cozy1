// apps/workers/src/jobs/sendNativePush.job.ts
//
// Mobile app Phase 0B: deliver one NativePushDelivery (one source event, one Expo device). Independent of
// SEND_PUSH_NOTIFICATION: it never reads or writes NotificationDelivery, browser subscriptions or legacy devices.
//
// 1. Claim atomically: a PENDING row, a retryable FAILED row whose next attempt is due, or a CLAIMED row whose claim
//    expired (worker crash). Anything else (already sent, skipped, claimed by another worker) is left alone.
// 2. Recheck before sending: the device is still the same active Expo registration (owner, family, revision, started
//    no later than dueAt), account consent and (for refinance) the property preference still cover dueAt, the user
//    still has access to the property, the event is inside the lookback, and the platform's transport is enabled.
//    A failed recheck is SKIPPED, never retried.
// 3. Send the fixed template and the stored versioned destination. A permanently invalid token disables the device
//    only while it still holds the same registration revision. Transient failures back off, up to a bounded number
//    of attempts.

import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { readApnsConfig, isApnsDeliveryEnabled, sendApnsNotification } from '../lib/apnsClient';
import { readFcmConfig, isFcmDeliveryEnabled, sendFcmNotification } from '../lib/fcmClient';
import { resolvePropertyAccess } from '@worker-shared/services/propertyAccess.service';
import {
  NATIVE_PUSH_CLAIM_TTL_MS,
  NATIVE_PUSH_LOOKBACK_MS,
  NATIVE_PUSH_MAX_ATTEMPTS,
  NATIVE_PUSH_TEMPLATES,
  consentCovers,
  nativePushBackoffMs,
  type NativePushTemplateKey,
} from '@worker-shared/services/nativePush/nativePushPolicy';
import { hasNativeConsent, nativeRefinanceOutboundEnabled } from '@worker-shared/services/nativePush/nativePushFanOut';

export type NativeSendResult = { ok: true; providerMessageId?: string | null } | { ok: false; reason: string; unregister: boolean };

export interface SendNativePushDeps {
  db: any;
  now: () => Date;
  transportEnabled: (platform: 'IOS' | 'ANDROID') => boolean;
  send: (platform: 'IOS' | 'ANDROID', token: string, payload: { title: string; body: string; destination: Record<string, unknown> }) => Promise<NativeSendResult>;
  hasPropertyAccess: (userId: string, propertyId: string) => Promise<boolean>;
  env: NodeJS.ProcessEnv;
}

const defaultDeps: SendNativePushDeps = {
  db: prisma,
  now: () => new Date(),
  transportEnabled: (platform) => (platform === 'IOS' ? isApnsDeliveryEnabled() : isFcmDeliveryEnabled()),
  send: async (platform, token, payload) => {
    if (platform === 'IOS') {
      const config = readApnsConfig();
      if (!config) return { ok: false, reason: 'apns_not_configured', unregister: false };
      const result = await sendApnsNotification(token, payload, config);
      return result.ok ? { ok: true } : { ok: false, reason: result.reason, unregister: result.unregister };
    }
    const config = readFcmConfig();
    if (!config) return { ok: false, reason: 'fcm_not_configured', unregister: false };
    const result = await sendFcmNotification(token, payload, config);
    return result.ok ? { ok: true, providerMessageId: result.messageId } : { ok: false, reason: result.reason, unregister: result.unregister };
  },
  hasPropertyAccess: async (userId, propertyId) => Boolean(await resolvePropertyAccess(userId, propertyId)),
  env: process.env,
};

export type SendNativePushOutcome = 'SENT' | 'SKIPPED' | 'RETRY' | 'FAILED' | 'NOT_CLAIMED';

/** Reasons are sanitized codes, never provider bodies or event text. */
function sanitize(reason: string): string {
  return reason.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80);
}

export async function sendNativePushJob(nativePushDeliveryId: string, partial?: Partial<SendNativePushDeps>): Promise<SendNativePushOutcome> {
  const deps = { ...defaultDeps, ...partial };
  const now = deps.now();
  const claim = await deps.db.nativePushDelivery.updateMany({
    where: {
      id: nativePushDeliveryId,
      OR: [
        { status: 'PENDING', nextAttemptAt: { lte: now } },
        { status: 'FAILED', attempts: { lt: NATIVE_PUSH_MAX_ATTEMPTS }, nextAttemptAt: { lte: now } },
        { status: 'CLAIMED', claimedAt: { lt: new Date(now.getTime() - NATIVE_PUSH_CLAIM_TTL_MS) } },
      ],
    },
    data: { status: 'CLAIMED', claimedAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) return 'NOT_CLAIMED';

  const row = await deps.db.nativePushDelivery.findUnique({
    where: { id: nativePushDeliveryId },
    include: { pushDevice: { select: { id: true, userId: true, platform: true, token: true, clientFamily: true, disabledAt: true, registrationRevision: true, registrationStartedAt: true } } },
  });
  const finish = (status: 'SENT' | 'SKIPPED' | 'FAILED', data: Record<string, unknown>) =>
    deps.db.nativePushDelivery.updateMany({ where: { id: nativePushDeliveryId, status: 'CLAIMED', claimedAt: now }, data: { status, claimedAt: null, ...data } });
  const skip = async (reason: string) => {
    await finish('SKIPPED', { failureReason: reason });
    return 'SKIPPED' as const;
  };
  if (!row) return 'NOT_CLAIMED';

  const device = row.pushDevice;
  if (!device || device.disabledAt || device.clientFamily !== 'MOBILE_NATIVE') return skip('DEVICE_INACTIVE');
  if (device.userId !== row.userId || device.registrationRevision !== row.registrationRevision) return skip('REGISTRATION_CHANGED');
  if (!device.registrationStartedAt || device.registrationStartedAt.getTime() > row.dueAt.getTime()) return skip('REGISTRATION_AFTER_EVENT');
  if (now.getTime() - row.dueAt.getTime() > NATIVE_PUSH_LOOKBACK_MS) return skip('EXPIRED');
  if (!(await hasNativeConsent(deps.db, row.userId, row.dueAt))) return skip('NO_NATIVE_CONSENT');
  if (row.category === 'REFINANCE') {
    if (!nativeRefinanceOutboundEnabled(deps.env)) return skip('DELIVERY_DISABLED');
    const preference = await deps.db.nativeRefinancePreference.findUnique({
      where: { userId_propertyId: { userId: row.userId, propertyId: row.propertyId } },
      select: { enabled: true, consentedAt: true, revokedAt: true, cadence: true },
    });
    if (!preference?.enabled || preference.cadence === 'MUTED' || !consentCovers(preference, row.dueAt)) return skip('NO_EXPLICIT_CONSENT');
  }
  if (row.propertyId && !(await deps.hasPropertyAccess(row.userId, row.propertyId))) return skip('NO_PROPERTY_ACCESS');
  if (!deps.transportEnabled(device.platform)) return skip('TRANSPORT_DISABLED');

  const template = NATIVE_PUSH_TEMPLATES[row.templateKey as NativePushTemplateKey];
  if (!template) return skip('UNKNOWN_TEMPLATE');

  const result = await deps.send(device.platform, device.token, { ...template, destination: row.destination });
  if (result.ok) {
    await finish('SENT', { sentAt: deps.now(), providerMessageId: result.providerMessageId ?? null, failureReason: null });
    return 'SENT';
  }
  const reason = sanitize(result.reason);
  if (result.unregister) {
    // Only the registration that this send was for: a device reassigned since then keeps working.
    await deps.db.pushDevice.updateMany({
      where: { id: device.id, userId: row.userId, registrationRevision: row.registrationRevision, disabledAt: null },
      data: { disabledAt: deps.now(), disabledReason: `provider_${reason}` },
    });
    await finish('FAILED', { failureReason: reason, attempts: NATIVE_PUSH_MAX_ATTEMPTS });
    return 'FAILED';
  }
  const attempts = row.attempts;
  if (attempts >= NATIVE_PUSH_MAX_ATTEMPTS) {
    await finish('FAILED', { failureReason: reason });
    logger.warn({ nativePushDeliveryId, reason }, '[NATIVE-PUSH] Delivery failed after the last attempt');
    return 'FAILED';
  }
  await finish('FAILED', { failureReason: reason, nextAttemptAt: new Date(now.getTime() + nativePushBackoffMs(attempts)) });
  return 'RETRY';
}
