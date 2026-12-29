// apps/backend/tests/unit/nativePushPhase0B.test.js
//
// Mobile app Phase 0B (docs/architecture/MOBILE_APP_IMPLEMENTATION_PLAN.md): Expo device registration, logout cleanup,
// native push consent, the Expo refinance preference and the shared native fan-out. Runs against an in-memory fake of
// the few Prisma models involved; nothing here touches a real database.

const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

function matches(row, where = {}) {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return cond.some((c) => matches(row, c));
    if (key === 'NOT') return !matches(row, cond);
    const value = row[key];
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond && !cond.in.includes(value)) return false;
      if ('not' in cond && (cond.not === null ? value === null || value === undefined : value === cond.not)) return false;
      if ('lte' in cond && !(value && value.getTime() <= cond.lte.getTime())) return false;
      if ('gte' in cond && !(value && value.getTime() >= cond.gte.getTime())) return false;
      if ('lt' in cond && !(value !== null && value !== undefined && (value instanceof Date ? value.getTime() < cond.lt.getTime() : value < cond.lt))) return false;
      return true;
    }
    return (value ?? null) === cond;
  });
}

function table(uniqueOf) {
  const rows = [];
  let seq = 0;
  const find = (where) => {
    const [key, value] = Object.entries(where)[0];
    if (key === 'id') return rows.find((r) => r.id === value);
    return rows.find((r) => Object.entries(value).every(([k, v]) => r[k] === v));
  };
  return {
    rows,
    findUnique: async ({ where }) => find(where) ?? null,
    findFirst: async ({ where }) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where } = {}) => rows.filter((r) => matches(r, where)),
    create: async ({ data }) => {
      const row = { id: `${uniqueOf}-${++seq}`, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    createMany: async ({ data }) => {
      let count = 0;
      for (const item of data) {
        if (rows.some((r) => r.sourceEventKey === item.sourceEventKey && r.pushDeviceId === item.pushDeviceId)) continue;
        rows.push({ id: `${uniqueOf}-${++seq}`, status: 'PENDING', attempts: 0, createdAt: new Date(), ...item });
        count++;
      }
      return { count };
    },
    update: async ({ where, data }) => Object.assign(find(where), data),
    updateMany: async ({ where, data }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
    upsert: async ({ where, create, update }) => {
      const existing = find(where);
      if (existing) return Object.assign(existing, update);
      const row = { id: `${uniqueOf}-${++seq}`, createdAt: new Date(), revokedAt: null, ...create };
      rows.push(row);
      return row;
    },
  };
}

function freshDb() {
  const db = {
    pushDevice: table('dev'),
    nativePushDelivery: table('npd'),
    notificationChannelConsent: table('consent'),
    nativeRefinancePreference: table('pref'),
    notificationPreference: table('np'),
    $queryRaw: async () => [],
  };
  db.$transaction = (work) => work(db);
  return db;
}

let db = freshDb();
const prismaPath = require.resolve('../../src/lib/prisma.ts');
require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: { get prisma() { return db; } } };

const devices = require('../../src/services/pushDevice.service.ts');
const settings = require('../../src/services/nativePush/nativePushSettings.service.ts');
const policy = require('../../src/services/nativePush/nativePushPolicy.ts');
const fanOut = require('../../src/services/nativePush/nativePushFanOut.ts');

const IOS = { platform: 'IOS', token: 'a'.repeat(64), bundleId: 'com.contracttocozy.app' };

test.beforeEach(() => { db = freshDb(); });

// ---- Registration ----

test('an Expo session registers MOBILE_NATIVE with revision 1, a server start time and the session binding', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  const [row] = db.pushDevice.rows;
  assert.equal(row.clientFamily, 'MOBILE_NATIVE');
  assert.equal(row.registrationRevision, 1);
  assert.ok(row.registrationStartedAt instanceof Date);
  assert.equal(row.registeredSessionId, 'session-1');
});

test('a heartbeat keeps the revision and start time but rebinds the session', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  const startedAt = db.pushDevice.rows[0].registrationStartedAt;
  await devices.registerDevice('user-1', { ...IOS, appVersion: '1.1.0' }, 'session-2');
  const [row] = db.pushDevice.rows;
  assert.equal(row.registrationRevision, 1);
  assert.equal(row.registrationStartedAt, startedAt);
  assert.equal(row.registeredSessionId, 'session-2');
  assert.equal(row.appVersion, '1.1.0');
});

test('reassignment to another account advances the revision and skips the old owner\'s outstanding sends', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  const device = db.pushDevice.rows[0];
  db.nativePushDelivery.rows.push({ id: 'n1', pushDeviceId: device.id, status: 'PENDING' }, { id: 'n2', pushDeviceId: device.id, status: 'SENT' });
  await devices.registerDevice('user-2', IOS, 'session-9');
  assert.equal(device.userId, 'user-2');
  assert.equal(device.registrationRevision, 2);
  assert.equal(db.nativePushDelivery.rows[0].status, 'SKIPPED');
  assert.equal(db.nativePushDelivery.rows[1].status, 'SENT', 'an outcome already reached is left alone');
});

test('reactivation of a disabled registration advances the revision', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  db.pushDevice.rows[0].disabledAt = new Date();
  await devices.registerDevice('user-1', IOS, 'session-1');
  assert.equal(db.pushDevice.rows[0].registrationRevision, 2);
  assert.equal(db.pushDevice.rows[0].disabledAt, null);
});

test('a new token from the same session retires the superseded registration', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  await devices.registerDevice('user-1', { ...IOS, token: 'b'.repeat(64) }, 'session-1');
  const [old, current] = db.pushDevice.rows;
  assert.ok(old.disabledAt);
  assert.equal(old.disabledReason, 'superseded_by_new_token');
  assert.equal(current.disabledAt ?? null, null);
});

test('a cross-family collision leaves the existing registration intact, in both directions', async () => {
  db.pushDevice.rows.push({ id: 'legacy', userId: 'user-1', ...IOS, clientFamily: null, disabledAt: null });
  await assert.rejects(devices.registerDevice('user-2', IOS, 'session-1'), devices.PushDeviceConflictError);
  assert.equal(db.pushDevice.rows[0].userId, 'user-1');
  assert.equal(db.pushDevice.rows[0].clientFamily, null);

  db = freshDb();
  await devices.registerDevice('user-1', IOS, 'session-1');
  await assert.rejects(devices.registerDevice('user-2', IOS), devices.PushDeviceConflictError);
  assert.equal(db.pushDevice.rows[0].userId, 'user-1');
});

test('lists and unregistration are scoped by family', async () => {
  db.pushDevice.rows.push({ id: 'legacy', userId: 'user-1', platform: 'IOS', token: 'c'.repeat(64), clientFamily: null, disabledAt: null, lastSeenAt: new Date(), createdAt: new Date() });
  await devices.registerDevice('user-1', IOS, 'session-1');
  assert.deepEqual((await devices.listDevices('user-1', 'session-1')).map((d) => d.platform), ['IOS']);
  assert.equal((await devices.listDevices('user-1', 'session-1')).length, 1);
  assert.equal((await devices.listDevices('user-1')).length, 1);
  // An Expo session cannot disable the legacy token, and a legacy caller cannot disable the Expo one.
  await devices.unregisterDevice('user-1', { platform: 'IOS', token: 'c'.repeat(64) }, 'session-1');
  await devices.unregisterDevice('user-1', { platform: 'IOS', token: IOS.token });
  assert.ok(db.pushDevice.rows.every((row) => !row.disabledAt));
  await devices.unregisterDevice('user-1', { platform: 'IOS', token: IOS.token }, 'session-1');
  assert.ok(db.pushDevice.rows.find((r) => r.clientFamily === 'MOBILE_NATIVE').disabledAt);
});

test('logout disables only the registration bound to that session; a rebound one survives a delayed old logout', async () => {
  await devices.registerDevice('user-1', IOS, 'session-1');
  await devices.registerDevice('user-1', IOS, 'session-2'); // re-registration from a newer session rebinds
  assert.equal(await devices.disableNativeDevicesForSession(db, 'user-1', 'session-1', new Date()), 0);
  assert.equal(db.pushDevice.rows[0].disabledAt ?? null, null);
  assert.equal(await devices.disableNativeDevicesForSession(db, 'user-1', 'session-2', new Date()), 1);
  assert.equal(db.pushDevice.rows[0].disabledReason, 'session_signed_out');
  assert.equal(await devices.disableNativeDevicesForSession(db, 'user-1', 'missing', new Date()), 0, 'a missing binding matches nothing');
});

// ---- Consent ----

test('native consent writes only the ALL/PUSH row, and a re-grant starts a new interval', async () => {
  assert.equal((await settings.getNativePushConsent('user-1')).granted, false);
  const first = await settings.setNativePushConsent('user-1', true);
  assert.equal(first.granted, true);
  const [row] = db.notificationChannelConsent.rows;
  assert.equal(row.category, 'ALL');
  assert.equal(row.channel, 'PUSH');
  const again = await settings.setNativePushConsent('user-1', true);
  assert.equal(again.consentedAt, first.consentedAt, 'granting while granted keeps the interval');
  assert.equal((await settings.setNativePushConsent('user-1', false)).granted, false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const regrant = await settings.setNativePushConsent('user-1', true);
  assert.ok(regrant.consentedAt > first.consentedAt);
  assert.equal(db.notificationChannelConsent.rows.length, 1);
  assert.equal(policy.consentCovers(row, new Date(first.consentedAt)), false, 'events before the re-grant are not covered');
});

// ---- Refinance preference ----

test('Expo refinance alerts default off and enabling needs consent, a device and a transport', async (t) => {
  const prev = process.env.APNS_DELIVERY_ENABLED;
  t.after(() => { process.env.APNS_DELIVERY_ENABLED = prev; });
  assert.equal((await settings.getNativeRefinancePreference('user-1', 'prop-1')).enabled, false);
  await assert.rejects(settings.setNativeRefinancePreference('user-1', 'prop-1', { enabled: true }), { code: 'NATIVE_PUSH_CONSENT_REQUIRED' });
  await settings.setNativePushConsent('user-1', true);
  await assert.rejects(settings.setNativeRefinancePreference('user-1', 'prop-1', { enabled: true }), { code: 'NATIVE_DEVICE_REQUIRED' });
  await devices.registerDevice('user-1', IOS, 'session-1');
  process.env.APNS_DELIVERY_ENABLED = 'false';
  await assert.rejects(settings.setNativeRefinancePreference('user-1', 'prop-1', { enabled: true }), { code: 'NATIVE_TRANSPORT_UNAVAILABLE' });
  process.env.APNS_DELIVERY_ENABLED = 'true';
  const on = await settings.setNativeRefinancePreference('user-1', 'prop-1', { enabled: true, sensitivity: 'EARLY' });
  assert.equal(on.enabled, true);
  assert.equal(on.sensitivity, 'EARLY');
  // Turning it off always works, even with no device or transport.
  process.env.APNS_DELIVERY_ENABLED = 'false';
  db.pushDevice.rows[0].disabledAt = new Date();
  const off = await settings.setNativeRefinancePreference('user-1', 'prop-1', { enabled: false });
  assert.equal(off.enabled, false);
  assert.ok(off.revokedAt);
});

// ---- Policy ----

test('native notification policy: routine waits, refinance has its own path, preferences mute, quiet and snooze', () => {
  const now = new Date('2026-12-29T12:00:00Z');
  const base = { category: 'MATERIAL_DEADLINE', urgency: 'MATERIAL', propertyId: 'prop-1', preferences: [], now };
  assert.deepEqual(policy.decideNativeNotification(base), { eligible: true });
  assert.equal(policy.decideNativeNotification({ ...base, urgency: 'ROUTINE' }).reason, 'ROUTINE_NOT_IMMEDIATE');
  assert.equal(policy.decideNativeNotification({ ...base, category: 'REFINANCE' }).reason, 'CATEGORY_HAS_OWN_PATH');
  assert.equal(policy.decideNativeNotification({ ...base, category: 'SAVINGS_BENEFITS' }).reason, 'NO_EXPLICIT_OPT_IN');
  const pref = (over) => ({ scopeKey: 'GLOBAL', category: 'ALL', enabled: true, cadence: 'IMMEDIATE', quietStart: null, quietEnd: null, timezone: 'UTC', snoozedUntil: null, ...over });
  assert.equal(policy.decideNativeNotification({ ...base, preferences: [pref({ enabled: false })] }).reason, 'MUTED');
  // The property-scoped, exact-category preference wins over a global ALL one.
  assert.equal(policy.decideNativeNotification({ ...base, preferences: [pref({ enabled: false }), pref({ scopeKey: 'PROPERTY:prop-1', category: 'MATERIAL_DEADLINE' })] }).eligible, true);
  assert.equal(policy.decideNativeNotification({ ...base, preferences: [pref({ snoozedUntil: new Date('2026-12-30T00:00:00Z') })] }).reason, 'SNOOZED');
  const quiet = pref({ quietStart: '11:00', quietEnd: '13:00' });
  assert.equal(policy.decideNativeNotification({ ...base, preferences: [quiet] }).reason, 'QUIET_HOURS');
  assert.equal(policy.decideNativeNotification({ ...base, urgency: 'CRITICAL', preferences: [quiet] }).eligible, true, 'critical ignores quiet hours');
});

test('native refinance policy mirrors the web safeguards', () => {
  const now = new Date('2026-12-29T12:00:00Z');
  const preference = { enabled: true, consentedAt: new Date('2026-12-01T00:00:00Z'), revokedAt: null, cadence: 'IMMEDIATE', sensitivity: 'BALANCED', quietStart: null, quietEnd: null, timezone: 'UTC' };
  const base = { preference, eventAt: now, alertReadiness: 'READY', confidenceLevel: 'GOOD', recentNativeAlert: false, transitionType: 'OPEN', materialChangeReasons: [], now };
  assert.deepEqual(policy.decideNativeRefinance(base), { eligible: true });
  assert.equal(policy.decideNativeRefinance({ ...base, preference: null }).reason, 'NO_EXPLICIT_CONSENT');
  assert.equal(policy.decideNativeRefinance({ ...base, eventAt: new Date('2026-11-01T00:00:00Z') }).reason, 'NO_EXPLICIT_CONSENT', 'consent after the event does not cover it');
  assert.equal(policy.decideNativeRefinance({ ...base, alertReadiness: 'STALE' }).reason, 'INPUTS_NOT_CURRENT');
  assert.equal(policy.decideNativeRefinance({ ...base, confidenceLevel: 'WEAK' }).reason, 'CONFIDENCE_BELOW_PREFERENCE');
  assert.equal(policy.decideNativeRefinance({ ...base, recentNativeAlert: true }).reason, 'COOLDOWN_ACTIVE');
  assert.equal(policy.decideNativeRefinance({ ...base, recentNativeAlert: true, transitionType: 'UPDATE', materialChangeReasons: ['BREAK_EVEN_IMPROVED'] }).eligible, true);
});

// ---- Fan-out ----

function fanOutDeps(over = {}) {
  const queued = [];
  return {
    queued,
    deps: {
      db,
      enqueue: async (ids) => { queued.push(...ids); },
      hasPropertyAccess: async () => true,
      env: { APNS_DELIVERY_ENABLED: 'true', FCM_DELIVERY_ENABLED: 'false', WORKER_OUTBOUND_NOTIFICATIONS_ENABLED: 'true', REFINANCE_PUSH_ALERTS_ENABLED: 'true' },
      now: () => new Date(),
      ...over,
    },
  };
}

async function consentedDevice() {
  await settings.setNativePushConsent('user-1', true);
  await new Promise((resolve) => setTimeout(resolve, 2));
  await devices.registerDevice('user-1', IOS, 'session-1');
  await new Promise((resolve) => setTimeout(resolve, 2));
}

test('notification fan-out persists one row per device, queues only its ID and is idempotent', async () => {
  await consentedDevice();
  const { deps, queued } = fanOutDeps();
  const input = { notificationId: 'notif-1', userId: 'user-1', createdAt: new Date(), propertyId: 'prop-1', category: 'SAFETY', urgency: 'URGENT' };
  assert.deepEqual(await fanOut.fanOutNativeNotification(input, deps), { status: 'QUEUED', created: 1 });
  assert.deepEqual(await fanOut.fanOutNativeNotification(input, deps), { status: 'QUEUED', created: 0 });
  const [row] = db.nativePushDelivery.rows;
  assert.equal(db.nativePushDelivery.rows.length, 1);
  assert.equal(row.sourceEventKey, 'notif-1');
  assert.equal(row.templateKey, 'HOME_ATTENTION');
  assert.deepEqual(row.destination, { v: 1, kind: 'ASK_HOME', propertyId: 'prop-1', notificationId: 'notif-1' });
  assert.equal(row.registrationRevision, 1);
  assert.deepEqual(queued, [row.id]);
});

test('notification fan-out is suppressed without consent, for events before the registration, without access or transport', async () => {
  const { deps } = fanOutDeps();
  const input = { notificationId: 'notif-1', userId: 'user-1', createdAt: new Date(), propertyId: 'prop-1', category: 'SAFETY', urgency: 'URGENT' };
  assert.equal((await fanOut.fanOutNativeNotification(input, deps)).reason, 'NO_NATIVE_CONSENT');
  await consentedDevice();
  assert.equal((await fanOut.fanOutNativeNotification({ ...input, createdAt: new Date(Date.now() - 60_000) }, deps)).reason, 'NO_NATIVE_CONSENT', 'consent granted after the event');
  db.notificationChannelConsent.rows[0].consentedAt = new Date(Date.now() - 3_600_000);
  assert.equal((await fanOut.fanOutNativeNotification({ ...input, createdAt: new Date(Date.now() - 60_000) }, deps)).reason, 'NO_ELIGIBLE_DEVICE', 'device registered after the event');
  const later = { ...input, createdAt: new Date() };
  assert.equal((await fanOut.fanOutNativeNotification(later, { ...deps, hasPropertyAccess: async () => false })).reason, 'NO_PROPERTY_ACCESS');
  assert.equal((await fanOut.fanOutNativeNotification(later, { ...deps, env: { ...deps.env, APNS_DELIVERY_ENABLED: 'false' } })).reason, 'NO_ELIGIBLE_DEVICE');
  assert.equal(db.nativePushDelivery.rows.length, 0);
});

test('a radar decision is never advanced: deferred waits for its release time', async () => {
  await consentedDevice();
  const { deps } = fanOutDeps();
  const decision = { userId: 'user-1', propertyId: 'prop-1', notificationId: 'notif-r', outcome: 'deferred', evaluatedAt: new Date(), deferredUntil: new Date(Date.now() + 3_600_000) };
  assert.equal((await fanOut.fanOutNativeRadarDecision(decision, deps)).reason, 'NOT_DUE');
  assert.equal((await fanOut.fanOutNativeRadarDecision({ ...decision, outcome: 'suppressed' }, deps)).reason, 'NOT_DELIVERABLE');
  assert.equal((await fanOut.fanOutNativeRadarDecision({ ...decision, outcome: 'immediate' }, deps)).status, 'QUEUED');
});

test('refinance fan-out uses refinance/<domainEventId>, a fixed template, and native-only cooldown history', async () => {
  await consentedDevice();
  db.nativeRefinancePreference.rows.push({ id: 'p', userId: 'user-1', propertyId: 'prop-1', enabled: true, consentedAt: new Date(Date.now() - 1000), revokedAt: null, cadence: 'IMMEDIATE', sensitivity: 'BALANCED', quietStart: null, quietEnd: null, timezone: 'UTC' });
  const { deps } = fanOutDeps();
  const input = { domainEventId: 'ev-1', propertyId: 'prop-1', snapshotId: 'snap-1', ownerUserId: 'user-1', eventAt: new Date(), transitionType: 'OPEN', materialChangeReasons: [], confidenceLevel: 'STRONG', alertReadiness: 'READY', rolloutAllowed: true };
  assert.equal((await fanOut.fanOutNativeRefinance(input, deps)).status, 'QUEUED');
  const [row] = db.nativePushDelivery.rows;
  assert.equal(row.sourceEventKey, 'refinance/ev-1');
  assert.equal(row.notificationId, null);
  assert.equal(row.templateKey, 'REFINANCE_UPDATE');
  assert.deepEqual(row.destination, { v: 1, kind: 'REFINANCE_WORKSPACE', propertyId: 'prop-1', sourceRef: 'snap-1' });
  // The same event again (recovery) is not blocked by its own row; a different event is in cooldown.
  assert.equal((await fanOut.fanOutNativeRefinance(input, deps)).status, 'QUEUED');
  assert.equal((await fanOut.fanOutNativeRefinance({ ...input, domainEventId: 'ev-2' }, deps)).reason, 'COOLDOWN_ACTIVE');
  assert.equal((await fanOut.fanOutNativeRefinance({ ...input, domainEventId: 'ev-3' }, { ...deps, env: { ...deps.env, REFINANCE_PUSH_ALERTS_ENABLED: 'false' } })).reason, 'DELIVERY_DISABLED');
  assert.equal((await fanOut.fanOutNativeRefinance({ ...input, domainEventId: 'ev-4', rolloutAllowed: false }, deps)).reason, 'ROLLOUT_DISABLED');
});

test('the lock-screen templates carry no event details', () => {
  for (const template of Object.values(policy.NATIVE_PUSH_TEMPLATES)) {
    assert.doesNotMatch(template.body, /\$|\d/);
  }
  assert.equal(policy.NATIVE_PUSH_TEMPLATES.REFINANCE_UPDATE.body, 'You have an update in Ask Cozy.');
});
