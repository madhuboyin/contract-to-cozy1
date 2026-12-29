// Mobile app Phase 0B (docs/architecture/MOBILE_APP_IMPLEMENTATION_PLAN.md): the rules native (Expo app) push shares
// between the backend (registration, consent, refinance preference) and the workers (fan-out, dispatch). Pure: no
// database or network access here, so both sides and their tests read one definition.
//
// Native push is independent of browser push. It never reads WEB_PUSH_DELIVERY_ENABLED, VAPID keys or browser
// subscriptions, and it never writes a NotificationDelivery row.

import type { PushDevicePlatform } from '@prisma/client';

/** The account-wide Expo push grant: one NotificationChannelConsent row, written only by /api/push/consent. */
export const NATIVE_PUSH_CONSENT = { category: 'ALL', channel: 'PUSH' } as const;
export const NATIVE_PUSH_CONSENT_VERSION = 'native-push-consent-v1' as const;

/** How far back the native poller looks for events that should have produced a send. */
export const NATIVE_PUSH_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** A claim older than this is treated as abandoned (worker crash) and may be claimed again. */
export const NATIVE_PUSH_CLAIM_TTL_MS = 5 * 60 * 1000;
export const NATIVE_PUSH_MAX_ATTEMPTS = 5;
/** How often the native poller replays due rows and repairs missed fan-out. */
export const NATIVE_PUSH_POLL_INTERVAL_MS = 5 * 60 * 1000;
/** Backoff after the n-th failed attempt (1-based); replayed by the poller, so never shorter than its interval. */
export function nativePushBackoffMs(attempts: number): number {
  return [5 * 60_000, 15 * 60_000, 60 * 60_000, 4 * 60 * 60_000][Math.min(Math.max(attempts, 1), 4) - 1];
}

export const REFINANCE_NATIVE_COOLDOWN_DAYS = 30;

/**
 * Whether a native transport may be used. The flag is the operator's switch for each transport (FCM stays off until
 * the Expo app registers Android tokens). The workers additionally require the transport's credentials; the backend
 * holds no credentials, so it reads the flags alone (set them on both).
 */
export function nativeTransportFlagOn(platform: PushDevicePlatform, env: NodeJS.ProcessEnv = process.env): boolean {
  return platform === 'IOS' ? env.APNS_DELIVERY_ENABLED === 'true' : env.FCM_DELIVERY_ENABLED === 'true';
}

// ---- Lock-screen payloads ----

/** Destination v1: a kind and opaque identifiers only. The app resolves the current authorized workspace on tap. */
export type NativeDestination =
  | { v: 1; kind: 'ASK_HOME'; propertyId: string | null; notificationId: string }
  | { v: 1; kind: 'REFINANCE_WORKSPACE'; propertyId: string; sourceRef: string };

/** Fixed lock-screen text per template. Never event text, amounts or addresses. */
export const NATIVE_PUSH_TEMPLATES = {
  ASK_UPDATE: { title: 'Ask Cozy', body: 'You have an update in Ask Cozy.' },
  HOME_ATTENTION: { title: 'Ask Cozy', body: 'Something at your home needs attention. Open Ask Cozy to see it.' },
  REFINANCE_UPDATE: { title: 'Ask Cozy', body: 'You have an update in Ask Cozy.' },
} as const;
export type NativePushTemplateKey = keyof typeof NATIVE_PUSH_TEMPLATES;

export function templateForCategory(category: string): NativePushTemplateKey {
  if (category === 'REFINANCE') return 'REFINANCE_UPDATE';
  return category === 'SAFETY' || category === 'ACTIVE_DAMAGE' ? 'HOME_ATTENTION' : 'ASK_UPDATE';
}

// ---- Eligibility ----

/** Refinance has its own Expo path (NativeRefinancePreference); Savings and Benefits needs an explicit PUSH opt-in. */
export const NATIVE_NOTIFICATION_EXCLUDED_CATEGORIES = new Set(['REFINANCE']);
export const NATIVE_EXPLICIT_OPT_IN_CATEGORIES = new Set(['SAVINGS_BENEFITS']);

type ConsentRow = { consentedAt: Date | null; revokedAt: Date | null } | null | undefined;

/** Active, and (when `asOf` is given) granted no later than it: a re-grant starts a new interval and never covers older events. */
export function consentCovers(consent: ConsentRow, asOf?: Date): boolean {
  if (!consent?.consentedAt || consent.revokedAt) return false;
  return !asOf || consent.consentedAt.getTime() <= asOf.getTime();
}

export type PushPreferenceRow = {
  scopeKey: string; category: string; enabled: boolean; cadence: string;
  quietStart: string | null; quietEnd: string | null; timezone: string; snoozedUntil: Date | null;
};

export function isQuietAt(window: { quietStart: string | null; quietEnd: string | null; timezone: string }, now: Date): boolean {
  if (!window.quietStart || !window.quietEnd) return false;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: window.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0) % 24;
    const minute = Number(parts.find(p => p.type === 'minute')?.value ?? 0);
    const current = hour * 60 + minute;
    const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const start = toMinutes(window.quietStart);
    const end = toMinutes(window.quietEnd);
    return start <= end ? current >= start && current < end : current >= start || current < end;
  } catch {
    return false;
  }
}

export type NativeNotificationDecision = { eligible: true } | { eligible: false; reason: string };

/**
 * Whether a notification may go to the Expo app now. Mirrors the web policy's immediate path: only non-routine
 * notifications are pushed (routine ones wait for digests), the user's PUSH preference for the category (property scope
 * first, then global; the exact category before ALL) can mute, snooze or quiet it, and a critical one ignores quiet
 * hours. A quiet or snoozed notification is not dropped: the poller looks again on its next pass, within the lookback.
 */
export function decideNativeNotification(input: {
  category: string;
  urgency: string;
  propertyId: string | null;
  preferences: PushPreferenceRow[];
  now: Date;
}): NativeNotificationDecision {
  if (NATIVE_NOTIFICATION_EXCLUDED_CATEGORIES.has(input.category)) return { eligible: false, reason: 'CATEGORY_HAS_OWN_PATH' };
  if (input.urgency === 'ROUTINE') return { eligible: false, reason: 'ROUTINE_NOT_IMMEDIATE' };
  const scopes = [input.propertyId ? `PROPERTY:${input.propertyId}` : null, 'GLOBAL'].filter(Boolean) as string[];
  const categories = NATIVE_EXPLICIT_OPT_IN_CATEGORIES.has(input.category) ? [input.category] : [input.category, 'ALL'];
  const rank = (p: PushPreferenceRow) => (scopes.length - scopes.indexOf(p.scopeKey)) * 10 + (p.category === input.category ? 1 : 0);
  const preference = input.preferences
    .filter(p => scopes.includes(p.scopeKey) && categories.includes(p.category))
    .sort((a, b) => rank(b) - rank(a))[0];
  if (NATIVE_EXPLICIT_OPT_IN_CATEGORIES.has(input.category) && !preference?.enabled) return { eligible: false, reason: 'NO_EXPLICIT_OPT_IN' };
  if (preference && (!preference.enabled || preference.cadence === 'MUTED')) return { eligible: false, reason: 'MUTED' };
  if (preference?.snoozedUntil && preference.snoozedUntil > input.now) return { eligible: false, reason: 'SNOOZED' };
  const critical = input.urgency === 'CRITICAL';
  if (preference && !critical && isQuietAt(preference, input.now)) return { eligible: false, reason: 'QUIET_HOURS' };
  return { eligible: true };
}

const CONFIDENCE_RANK: Record<string, number> = { WEAK: 1, GOOD: 2, STRONG: 3 };
const MINIMUM_CONFIDENCE: Record<string, string> = { CONSERVATIVE: 'STRONG', BALANCED: 'GOOD', EARLY: 'WEAK' };

export type NativeRefinanceDecision = { eligible: true } | { eligible: false; reason: string };

/**
 * The Expo refinance alert gate. The same safeguards as the web decision (decideRefinanceExternalAlert): explicit
 * property-level consent, current inputs, confidence at or above the chosen sensitivity, and a cooldown. The cooldown
 * reads only native delivery history, so a native send never consumes the browser or email cooldown, or the reverse.
 */
export function decideNativeRefinance(input: {
  preference: { enabled: boolean; consentedAt: Date | null; revokedAt: Date | null; cadence: string; sensitivity: string; quietStart: string | null; quietEnd: string | null; timezone: string } | null;
  eventAt: Date;
  alertReadiness: string;
  confidenceLevel: string | null;
  recentNativeAlert: boolean;
  transitionType: 'OPEN' | 'UPDATE';
  materialChangeReasons: string[];
  now: Date;
}): NativeRefinanceDecision {
  const p = input.preference;
  if (!p?.enabled || !consentCovers(p, input.eventAt)) return { eligible: false, reason: 'NO_EXPLICIT_CONSENT' };
  if (p.cadence === 'MUTED') return { eligible: false, reason: 'MUTED' };
  if (input.alertReadiness !== 'READY') return { eligible: false, reason: 'INPUTS_NOT_CURRENT' };
  const material = input.materialChangeReasons.some(r => ['MONTHLY_SAVINGS_IMPROVED', 'BREAK_EVEN_IMPROVED', 'MARKET_RATE_IMPROVED'].includes(r));
  if (input.recentNativeAlert && !(input.transitionType === 'UPDATE' && material)) return { eligible: false, reason: 'COOLDOWN_ACTIVE' };
  const minimum = MINIMUM_CONFIDENCE[p.sensitivity] ?? 'GOOD';
  if (!input.confidenceLevel || (CONFIDENCE_RANK[input.confidenceLevel] ?? 0) < CONFIDENCE_RANK[minimum]) return { eligible: false, reason: 'CONFIDENCE_BELOW_PREFERENCE' };
  if (isQuietAt(p, input.now)) return { eligible: false, reason: 'QUIET_HOURS' };
  return { eligible: true };
}
