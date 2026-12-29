// apps/backend/src/services/pushDevice.service.ts
//
// Native mobile push device registration (PWA audit remediation B4). Stores
// APNs / FCM device tokens so the workers push pipeline can deliver to a native
// app alongside browser Web Push. The tokens themselves are not credentials —
// delivery credentials (APNS_*) live only in the workers environment.

import { prisma } from '../lib/prisma';
import type {
  RegisterPushDeviceInput,
  UnregisterPushDeviceInput,
} from '../validators/pushDevice.validators';

export interface PushDeviceView {
  id: string;
  platform: 'IOS' | 'ANDROID';
  bundleId: string | null;
  appVersion: string | null;
  deviceName: string | null;
  lastSeenAt: string;
  createdAt: string;
}

function toView(device: {
  id: string;
  platform: string;
  bundleId: string | null;
  appVersion: string | null;
  deviceName: string | null;
  lastSeenAt: Date;
  createdAt: Date;
}): PushDeviceView {
  return {
    id: device.id,
    platform: device.platform as 'IOS' | 'ANDROID',
    bundleId: device.bundleId,
    appVersion: device.appVersion,
    deviceName: device.deviceName,
    lastSeenAt: device.lastSeenAt.toISOString(),
    createdAt: device.createdAt.toISOString(),
  };
}

export class PushDeviceConflictError extends Error {
  readonly code = 'PUSH_DEVICE_FAMILY_CONFLICT';
  constructor() {
    super('This device token is registered to a different app. Remove it there first.');
  }
}

/** Mobile app Phase 0B: the client family is derived from the verified session, never from the request body. */
export type PushClientFamilyScope = 'MOBILE_NATIVE' | null;
export function familyForSession(mobileSessionId: string | undefined): PushClientFamilyScope {
  return mobileSessionId ? 'MOBILE_NATIVE' : null;
}

type DbClient = Pick<typeof prisma, 'pushDevice' | 'nativePushDelivery'>;

/** Outstanding native sends for a device that no longer belongs to the registration that queued them. */
async function skipOutstandingNativeSends(db: DbClient, pushDeviceIds: string[], reason: string) {
  if (pushDeviceIds.length === 0) return;
  await db.nativePushDelivery.updateMany({
    where: { pushDeviceId: { in: pushDeviceIds }, status: { in: ['PENDING', 'CLAIMED', 'FAILED'] } },
    data: { status: 'SKIPPED', failureReason: reason },
  });
}

/**
 * Register (or refresh) a device token for the current user. A token is unique
 * per platform, so if it was previously registered — even to another account
 * on a shared device — it is re-pointed at this user and re-enabled.
 *
 * A legacy (non-Expo) caller keeps exactly that behaviour, except that it can no longer take over a token an Expo
 * session registered. An Expo session (mobileSessionId present) registers MOBILE_NATIVE devices: see
 * registerNativeDevice.
 */
export async function registerDevice(
  userId: string,
  input: RegisterPushDeviceInput,
  mobileSessionId?: string,
): Promise<PushDeviceView> {
  if (mobileSessionId) return registerNativeDevice(userId, input, mobileSessionId);
  const existing = await prisma.pushDevice.findUnique({
    where: { platform_token: { platform: input.platform, token: input.token } },
    select: { clientFamily: true },
  });
  if (existing?.clientFamily) throw new PushDeviceConflictError();
  const now = new Date();
  const device = await prisma.pushDevice.upsert({
    where: { platform_token: { platform: input.platform, token: input.token } },
    create: {
      userId,
      platform: input.platform,
      token: input.token,
      bundleId: input.bundleId ?? null,
      appVersion: input.appVersion ?? null,
      deviceName: input.deviceName ?? null,
      lastSeenAt: now,
    },
    update: {
      userId,
      bundleId: input.bundleId ?? null,
      appVersion: input.appVersion ?? null,
      deviceName: input.deviceName ?? null,
      lastSeenAt: now,
      disabledAt: null,
      disabledReason: null,
    },
  });
  return toView(device);
}

/**
 * Expo registration (mobile app Phase 0B), in one transaction:
 * - a token held by a legacy registration is a cross-family collision: the existing row is left as it is (409);
 * - a new token, an owner change or a reactivation starts a new registration: the revision advances,
 *   registrationStartedAt is set to the server time and any outstanding native sends for the old registration are
 *   skipped. Consent is account-level and is never moved with the device;
 * - otherwise it is a heartbeat: metadata and lastSeenAt change, the revision and start time are kept;
 * - every case binds the registration to the calling session, so a delayed logout of an older session cannot
 *   disable it, and retires other active Expo registrations bound to the same session (a replaced token).
 */
async function registerNativeDevice(userId: string, input: RegisterPushDeviceInput, sessionId: string): Promise<PushDeviceView> {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const key = { platform_token: { platform: input.platform, token: input.token } };
    await tx.$queryRaw`SELECT id FROM push_devices WHERE platform = ${input.platform}::"PushDevicePlatform" AND token = ${input.token} FOR UPDATE`;
    const existing = await tx.pushDevice.findUnique({ where: key });
    if (existing && existing.clientFamily !== 'MOBILE_NATIVE') throw new PushDeviceConflictError();
    const metadata = {
      bundleId: input.bundleId ?? null,
      appVersion: input.appVersion ?? null,
      deviceName: input.deviceName ?? null,
      lastSeenAt: now,
      registeredSessionId: sessionId,
    };
    let device;
    if (!existing) {
      device = await tx.pushDevice.create({
        data: {
          userId, platform: input.platform, token: input.token, ...metadata,
          clientFamily: 'MOBILE_NATIVE', registrationRevision: 1, registrationStartedAt: now,
        },
      });
    } else if (existing.userId !== userId || existing.disabledAt || existing.registrationStartedAt === null) {
      await skipOutstandingNativeSends(tx, [existing.id], 'REGISTRATION_SUPERSEDED');
      device = await tx.pushDevice.update({
        where: { id: existing.id },
        data: {
          userId, ...metadata, disabledAt: null, disabledReason: null,
          registrationRevision: (existing.registrationRevision ?? 0) + 1, registrationStartedAt: now,
        },
      });
    } else {
      device = await tx.pushDevice.update({ where: { id: existing.id }, data: metadata });
    }
    const superseded = await tx.pushDevice.findMany({
      where: { registeredSessionId: sessionId, clientFamily: 'MOBILE_NATIVE', disabledAt: null, id: { not: device.id } },
      select: { id: true },
    });
    if (superseded.length) {
      const ids = superseded.map((row) => row.id);
      await tx.pushDevice.updateMany({ where: { id: { in: ids } }, data: { disabledAt: now, disabledReason: 'superseded_by_new_token' } });
      await skipOutstandingNativeSends(tx, ids, 'REGISTRATION_SUPERSEDED');
    }
    return toView(device);
  });
}

/**
 * Unregister a device token (called on sign-out or when the user turns
 * notifications off). Soft-disable so we keep a record and the delivery worker
 * stops targeting it. No-op — not an error — if the token is unknown or already
 * belongs to someone else, or (Phase 0B) to the other client family.
 */
export async function unregisterDevice(
  userId: string,
  input: UnregisterPushDeviceInput,
  mobileSessionId?: string,
): Promise<void> {
  const clientFamily = familyForSession(mobileSessionId);
  const where = { platform: input.platform, token: input.token, userId, clientFamily, disabledAt: null };
  if (!clientFamily) {
    await prisma.pushDevice.updateMany({ where, data: { disabledAt: new Date(), disabledReason: 'unregistered_by_user' } });
    return;
  }
  await prisma.$transaction(async (tx) => {
    const rows = await tx.pushDevice.findMany({ where, select: { id: true } });
    if (!rows.length) return;
    const ids = rows.map((row) => row.id);
    await tx.pushDevice.updateMany({ where: { id: { in: ids } }, data: { disabledAt: new Date(), disabledReason: 'unregistered_by_user' } });
    await skipOutstandingNativeSends(tx, ids, 'DEVICE_UNREGISTERED');
  });
}

export async function listDevices(userId: string, mobileSessionId?: string): Promise<PushDeviceView[]> {
  const devices = await prisma.pushDevice.findMany({
    where: { userId, clientFamily: familyForSession(mobileSessionId), disabledAt: null },
    orderBy: { lastSeenAt: 'desc' },
  });
  return devices.map(toView);
}

/**
 * Logout of a native session (mobileSession.service useMobileSession, inside its transaction): disable the Expo
 * registrations currently bound to that verified user and session. A registration a newer session has since rebound
 * is not matched, a missing binding matches nothing, and account consent is left as it is.
 */
export async function disableNativeDevicesForSession(db: DbClient, userId: string, sessionId: string, now: Date) {
  const rows = await db.pushDevice.findMany({
    where: { userId, registeredSessionId: sessionId, clientFamily: 'MOBILE_NATIVE', disabledAt: null },
    select: { id: true },
  });
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  await db.pushDevice.updateMany({ where: { id: { in: ids }, registeredSessionId: sessionId }, data: { disabledAt: now, disabledReason: 'session_signed_out' } });
  await skipOutstandingNativeSends(db, ids, 'SESSION_SIGNED_OUT');
  return ids.length;
}
