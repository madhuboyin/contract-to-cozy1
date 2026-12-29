// Mobile app Phase 0B: Expo push consent and the property-level Expo refinance preference. Neither reads or writes the
// web notification settings (/api/ask/notification-settings), email consent rows, browser push subscriptions or the
// browser refinance preference rows.

import { prisma } from '../../lib/prisma';
import { NATIVE_PUSH_CONSENT, NATIVE_PUSH_CONSENT_VERSION, consentCovers, nativeTransportFlagOn } from './nativePushPolicy';

export type NativePushConsentView = { granted: boolean; consentedAt: string | null; revokedAt: string | null };

function consentKey(userId: string) {
  return { userId_category_channel: { userId, category: NATIVE_PUSH_CONSENT.category, channel: NATIVE_PUSH_CONSENT.channel } };
}

function toConsentView(row: { consentedAt: Date | null; revokedAt: Date | null } | null): NativePushConsentView {
  return {
    granted: consentCovers(row),
    consentedAt: row?.consentedAt?.toISOString() ?? null,
    revokedAt: row?.revokedAt?.toISOString() ?? null,
  };
}

export async function getNativePushConsent(userId: string): Promise<NativePushConsentView> {
  return toConsentView(await prisma.notificationChannelConsent.findUnique({ where: consentKey(userId) }));
}

/**
 * Grant or revoke the account-wide Expo push consent. A grant after a revocation starts a new interval (consentedAt is
 * the grant time), so events from before it are never sent. Granting again while already granted keeps the original
 * interval.
 */
export async function setNativePushConsent(userId: string, granted: boolean): Promise<NativePushConsentView> {
  const now = new Date();
  const existing = await prisma.notificationChannelConsent.findUnique({ where: consentKey(userId) });
  if (granted) {
    if (consentCovers(existing)) return toConsentView(existing);
    const row = await prisma.notificationChannelConsent.upsert({
      where: consentKey(userId),
      create: { userId, ...NATIVE_PUSH_CONSENT, consentVersion: NATIVE_PUSH_CONSENT_VERSION, consentedAt: now, consentedByUserId: userId },
      update: { consentVersion: NATIVE_PUSH_CONSENT_VERSION, consentedAt: now, consentedByUserId: userId, revokedAt: null },
    });
    return toConsentView(row);
  }
  if (!existing || existing.revokedAt) return toConsentView(existing);
  return toConsentView(await prisma.notificationChannelConsent.update({ where: { id: existing.id }, data: { revokedAt: now } }));
}

export type NativeRefinancePreferenceView = {
  propertyId: string;
  enabled: boolean;
  consentedAt: string | null;
  revokedAt: string | null;
  cadence: 'IMMEDIATE' | 'MUTED';
  sensitivity: 'CONSERVATIVE' | 'BALANCED' | 'EARLY';
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string;
};

export type NativeRefinancePreferenceInput = {
  enabled: boolean;
  cadence?: 'IMMEDIATE' | 'MUTED';
  sensitivity?: 'CONSERVATIVE' | 'BALANCED' | 'EARLY';
  quietStart?: string | null;
  quietEnd?: string | null;
  timezone?: string;
};

export class NativeRefinancePreferenceError extends Error {
  constructor(readonly code: 'NATIVE_PUSH_CONSENT_REQUIRED' | 'NATIVE_DEVICE_REQUIRED' | 'NATIVE_TRANSPORT_UNAVAILABLE', message: string) {
    super(message);
  }
}

const DEFAULT_VIEW = { enabled: false, consentedAt: null, revokedAt: null, cadence: 'IMMEDIATE', sensitivity: 'BALANCED', quietStart: null, quietEnd: null, timezone: 'UTC' } as const;

function toPreferenceView(propertyId: string, row: any): NativeRefinancePreferenceView {
  if (!row) return { propertyId, ...DEFAULT_VIEW };
  return {
    propertyId,
    enabled: Boolean(row.enabled && row.consentedAt && !row.revokedAt),
    consentedAt: row.consentedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    cadence: row.cadence === 'MUTED' ? 'MUTED' : 'IMMEDIATE',
    sensitivity: row.sensitivity,
    quietStart: row.quietStart,
    quietEnd: row.quietEnd,
    timezone: row.timezone,
  };
}

export async function getNativeRefinancePreference(userId: string, propertyId: string): Promise<NativeRefinancePreferenceView> {
  const row = await prisma.nativeRefinancePreference.findUnique({ where: { userId_propertyId: { userId, propertyId } } });
  return toPreferenceView(propertyId, row);
}

/**
 * Enabling is a deliberate property-level consent: it requires active account-wide Expo consent, an active Expo
 * registration for this user, and a transport switched on for that registration's platform. Turning it off is always
 * allowed. Re-enabling after a revocation starts a new consent interval.
 */
export async function setNativeRefinancePreference(userId: string, propertyId: string, input: NativeRefinancePreferenceInput): Promise<NativeRefinancePreferenceView> {
  const now = new Date();
  const existing = await prisma.nativeRefinancePreference.findUnique({ where: { userId_propertyId: { userId, propertyId } } });
  const tuning = {
    ...(input.cadence ? { cadence: input.cadence } : {}),
    ...(input.sensitivity ? { sensitivity: input.sensitivity } : {}),
    ...(input.quietStart !== undefined ? { quietStart: input.quietStart } : {}),
    ...(input.quietEnd !== undefined ? { quietEnd: input.quietEnd } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
  };
  if (!input.enabled) {
    const row = await prisma.nativeRefinancePreference.upsert({
      where: { userId_propertyId: { userId, propertyId } },
      create: { userId, propertyId, enabled: false, ...tuning },
      update: { enabled: false, ...(existing?.consentedAt && !existing.revokedAt ? { revokedAt: now } : {}), ...tuning },
    });
    return toPreferenceView(propertyId, row);
  }
  const consent = await prisma.notificationChannelConsent.findUnique({ where: consentKey(userId) });
  if (!consentCovers(consent)) {
    throw new NativeRefinancePreferenceError('NATIVE_PUSH_CONSENT_REQUIRED', 'Turn on Ask Cozy notifications first.');
  }
  const devices = await prisma.pushDevice.findMany({
    where: { userId, clientFamily: 'MOBILE_NATIVE', disabledAt: null, registrationStartedAt: { not: null } },
    select: { platform: true },
  });
  if (!devices.length) {
    throw new NativeRefinancePreferenceError('NATIVE_DEVICE_REQUIRED', 'Allow notifications on this device first.');
  }
  if (!devices.some((device) => nativeTransportFlagOn(device.platform))) {
    throw new NativeRefinancePreferenceError('NATIVE_TRANSPORT_UNAVAILABLE', 'Notifications are not available on this device yet.');
  }
  const active = Boolean(existing?.enabled && existing.consentedAt && !existing.revokedAt);
  const row = await prisma.nativeRefinancePreference.upsert({
    where: { userId_propertyId: { userId, propertyId } },
    create: { userId, propertyId, enabled: true, consentedAt: now, ...tuning },
    update: { enabled: true, ...(active ? {} : { consentedAt: now, revokedAt: null }), ...tuning },
  });
  return toPreferenceView(propertyId, row);
}
