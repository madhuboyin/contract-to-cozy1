// apps/workers/tests/unit/nativePushDelivery.test.js
//
// Mobile app Phase 0B: the Expo push job, the native poller, the FCM client and the independence of the legacy paths.
// In-memory fakes only; no database, queue or provider is reached.

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');

const { sendNativePushJob } = require('../../src/jobs/sendNativePush.job');
const { nativePushTick } = require('../../src/runners/nativePush.poller');
const { radarNotificationDeliveryTick } = require('../../src/runners/radarNotificationDelivery.poller');
const fcm = require('../../src/lib/fcmClient');

const NOW = new Date('2026-12-29T12:00:00Z');
const HOUR = 3_600_000;

function world(over = {}) {
  const device = { id: 'dev-1', userId: 'user-1', platform: 'IOS', token: 'tok', clientFamily: 'MOBILE_NATIVE', disabledAt: null, registrationRevision: 2, registrationStartedAt: new Date(NOW.getTime() - 2 * HOUR), ...over.device };
  const row = { id: 'npd-1', userId: 'user-1', propertyId: 'prop-1', pushDeviceId: 'dev-1', registrationRevision: 2, category: 'SAFETY', templateKey: 'HOME_ATTENTION', destination: { v: 1, kind: 'ASK_HOME', propertyId: 'prop-1', notificationId: 'n-1' }, status: 'PENDING', attempts: 0, dueAt: new Date(NOW.getTime() - HOUR), nextAttemptAt: new Date(NOW.getTime() - HOUR), claimedAt: null, ...over.row };
  const consent = { consentedAt: new Date(NOW.getTime() - 3 * HOUR), revokedAt: null, ...over.consent };
  const deviceUpdates = [];
  const db = {
    nativePushDelivery: {
      updateMany: async ({ where, data }) => {
        if (where.OR) {
          const claimable = where.OR.some((c) => c.status === row.status && (c.status !== 'FAILED' || row.attempts < c.attempts.lt) && (!c.nextAttemptAt || row.nextAttemptAt <= c.nextAttemptAt.lte) && (!c.claimedAt || (row.claimedAt && row.claimedAt < c.claimedAt.lt)));
          if (!claimable) return { count: 0 };
          Object.assign(row, { status: 'CLAIMED', claimedAt: data.claimedAt, attempts: row.attempts + 1 });
          return { count: 1 };
        }
        if (row.status !== where.status || row.claimedAt !== where.claimedAt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      findUnique: async () => ({ ...row, pushDevice: device }),
    },
    notificationChannelConsent: { findUnique: async () => consent },
    nativeRefinancePreference: { findUnique: async () => over.refinancePreference ?? null },
    pushDevice: {
      updateMany: async (args) => {
        deviceUpdates.push(args);
        const hit = args.where.registrationRevision === device.registrationRevision && args.where.userId === device.userId;
        if (hit) Object.assign(device, args.data);
        return { count: hit ? 1 : 0 };
      },
    },
  };
  const sent = [];
  const deps = {
    db,
    now: () => NOW,
    transportEnabled: () => true,
    send: async (platform, token, payload) => { sent.push({ platform, token, payload }); return over.result ?? { ok: true, providerMessageId: 'm-1' }; },
    hasPropertyAccess: async () => over.access ?? true,
    env: { WORKER_OUTBOUND_NOTIFICATIONS_ENABLED: 'true', REFINANCE_PUSH_ALERTS_ENABLED: 'true' },
  };
  return { row, device, db, deps, sent, deviceUpdates };
}

test('a due native delivery is claimed, rechecked and sent with the fixed template and stored destination', async () => {
  const w = world();
  assert.equal(await sendNativePushJob('npd-1', w.deps), 'SENT');
  assert.equal(w.row.status, 'SENT');
  assert.equal(w.row.providerMessageId, 'm-1');
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].payload.body, 'Something at your home needs attention. Open Ask Cozy to see it.');
  assert.deepEqual(w.sent[0].payload.destination, w.row.destination);
  // A second job for the same row finds nothing to claim and sends nothing.
  assert.equal(await sendNativePushJob('npd-1', w.deps), 'NOT_CLAIMED');
  assert.equal(w.sent.length, 1);
});

for (const [name, over, reason] of [
  ['the device was reassigned (revision changed)', { device: { registrationRevision: 3 } }, 'REGISTRATION_CHANGED'],
  ['the device now belongs to someone else', { device: { userId: 'user-2' } }, 'REGISTRATION_CHANGED'],
  ['the device was disabled', { device: { disabledAt: NOW } }, 'DEVICE_INACTIVE'],
  ['the registration started after the event', { device: { registrationStartedAt: NOW } }, 'REGISTRATION_AFTER_EVENT'],
  ['consent was revoked', { consent: { revokedAt: NOW } }, 'NO_NATIVE_CONSENT'],
  ['consent was re-granted after the event', { consent: { consentedAt: NOW } }, 'NO_NATIVE_CONSENT'],
  ['property access was lost', { access: false }, 'NO_PROPERTY_ACCESS'],
  ['the event is older than the lookback', { row: { dueAt: new Date(NOW.getTime() - 25 * HOUR) }, device: { registrationStartedAt: new Date(NOW.getTime() - 30 * HOUR) } }, 'EXPIRED'],
  ['the refinance preference was turned off', { row: { category: 'REFINANCE', templateKey: 'REFINANCE_UPDATE' }, refinancePreference: { enabled: false } }, 'NO_EXPLICIT_CONSENT'],
]) {
  test(`a native delivery is skipped, not sent, when ${name}`, async () => {
    const w = world(over);
    assert.equal(await sendNativePushJob('npd-1', w.deps), 'SKIPPED');
    assert.equal(w.row.status, 'SKIPPED');
    assert.equal(w.row.failureReason, reason);
    assert.equal(w.sent.length, 0);
  });
}

test('a transient failure backs off and stays retryable; the last attempt is terminal', async () => {
  const w = world({ result: { ok: false, reason: 'timeout', unregister: false } });
  assert.equal(await sendNativePushJob('npd-1', w.deps), 'RETRY');
  assert.equal(w.row.status, 'FAILED');
  assert.equal(w.row.nextAttemptAt.getTime(), NOW.getTime() + 5 * 60_000);
  const last = world({ result: { ok: false, reason: 'timeout', unregister: false }, row: { status: 'FAILED', attempts: 4 } });
  assert.equal(await sendNativePushJob('npd-1', last.deps), 'FAILED');
  assert.equal(last.row.attempts, 5);
});

test('a dead token disables only the registration the send was for', async () => {
  const w = world({ result: { ok: false, reason: 'Unregistered', unregister: true } });
  assert.equal(await sendNativePushJob('npd-1', w.deps), 'FAILED');
  assert.equal(w.deviceUpdates[0].where.registrationRevision, 2);
  assert.ok(w.device.disabledAt);
  assert.equal(w.row.attempts, 5, 'never retried');
});

test('an expired claim from a crashed worker is claimed again', async () => {
  const w = world({ row: { status: 'CLAIMED', claimedAt: new Date(NOW.getTime() - 10 * 60_000), attempts: 1 } });
  assert.equal(await sendNativePushJob('npd-1', w.deps), 'SENT');
  const fresh = world({ row: { status: 'CLAIMED', claimedAt: new Date(NOW.getTime() - 60_000), attempts: 1 } });
  assert.equal(await sendNativePushJob('npd-1', fresh.deps), 'NOT_CLAIMED');
});

// ---- Poller ----

function tickDeps(over = {}) {
  const calls = { notifications: [], radar: [], refinance: [], enqueued: [] };
  const db = {
    notification: { findMany: async (args) => { calls.notificationQuery = args; return over.notifications ?? []; } },
    propertyRadarNotificationDecision: { findMany: async () => over.decisions ?? [] },
    domainEvent: { findMany: async () => over.events ?? [] },
    nativePushDelivery: { findMany: async (args) => { calls.replayQuery = args; return over.replay ?? []; } },
  };
  return {
    calls,
    deps: {
      db,
      now: () => NOW,
      transportsEnabled: () => over.transports ?? true,
      enqueue: async (id, jobId) => { calls.enqueued.push({ id, jobId }); },
      fanOutNotification: async (input) => { calls.notifications.push(input); return { status: 'QUEUED', created: 1 }; },
      fanOutRadar: async (input) => { calls.radar.push(input); return { status: 'SUPPRESSED', reason: 'X' }; },
      refinance: async (input) => { calls.refinance.push(input); return { status: 'QUEUED', created: 1 }; },
    },
  };
}

test('the native poller does nothing while both native transports are disabled', async () => {
  const { deps, calls } = tickDeps({ transports: false, notifications: [{ id: 'n' }] });
  assert.equal((await nativePushTick(deps)).skipped, 'TRANSPORTS_DISABLED');
  assert.equal(calls.notifications.length, 0);
});

test('the native poller repairs missed fan-out and replays due rows with a fresh job ID', async () => {
  const { deps, calls } = tickDeps({
    notifications: [
      { id: 'n-1', userId: 'user-1', createdAt: NOW, metadata: { propertyId: 'prop-1', notificationPolicy: { category: 'SAFETY', urgency: 'URGENT' } } },
      { id: 'n-dry', userId: 'user-1', createdAt: NOW, metadata: { outboundSuppressed: true, notificationPolicy: { category: 'SAFETY', urgency: 'URGENT' } } },
    ],
    decisions: [{ id: 'd-1', userId: 'user-1', propertyId: 'prop-1', notificationId: 'n-r', outcome: 'immediate', evaluatedAt: NOW, deferredUntil: null }],
    events: [
      { id: 'ev-1', type: 'REFINANCE_OPPORTUNITY_OPENED', propertyId: 'prop-1', payload: { snapshotId: 's-1', transitionType: 'OPEN' }, createdAt: NOW },
      { id: 'ev-2', type: 'REFINANCE_OPPORTUNITY_UPDATED', propertyId: 'prop-1', payload: { snapshotId: 's-2', transitionType: 'OPEN' }, createdAt: NOW },
    ],
    replay: [{ id: 'npd-9' }],
  });
  const result = await nativePushTick(deps);
  assert.deepEqual(calls.notifications.map((n) => n.notificationId), ['n-1'], 'dry-run notifications are never pushed later');
  assert.equal(calls.notifications[0].category, 'SAFETY');
  assert.equal(calls.notifications[0].propertyId, 'prop-1');
  assert.equal(calls.radar.length, 1);
  assert.deepEqual(calls.refinance.map((e) => e.domainEventId), ['ev-1'], 'a transition that does not match its type is skipped');
  // Dry-run and routine notifications and radar's own notifications are excluded by the query.
  assert.equal(calls.notificationQuery.where.NOT, undefined, 'the dry-run check is not a SQL NOT on a JSON path');
  assert.deepEqual(calls.notificationQuery.where.metadata, { path: ['priority'], equals: 'HIGH' });
  assert.deepEqual(calls.notificationQuery.where.type, { not: 'HOME_EVENT_RADAR_ALERT' });
  assert.equal(calls.enqueued[0].id, 'npd-9');
  assert.match(calls.enqueued[0].jobId, /^native-npd-9-r\d+$/);
  assert.equal(result.queued, 2);
  assert.equal(result.replayed, 1);
});

test('a failing recovery scan is recorded and does not stop the other scans', async () => {
  const { deps, calls } = tickDeps({ replay: [{ id: 'npd-1' }] });
  deps.db.notification.findMany = async () => { throw new Error('boom'); };
  const result = await nativePushTick(deps);
  assert.equal(result.scanErrors, 1);
  assert.equal(calls.enqueued.length, 1);
});

// ---- Legacy independence ----

test('the radar poller\'s legacy result is unchanged when native fan-out throws', async () => {
  const db = {
    propertyRadarNotificationDecision: { findMany: async () => [] },
    notificationDelivery: { updateMany: async () => ({ count: 0 }) },
  };
  const queue = { add: async () => {} };
  const result = await radarNotificationDeliveryTick({ db, emailQueue: queue, pushQueue: queue, batchSize: 10, nativeFanOut: async () => { throw new Error('native down'); } });
  assert.deepEqual(result, { examined: 0, enqueued: 0, skipped: 0, failed: 0 });
});

test('the legacy push job selects only legacy (null-family) iOS devices', () => {
  const source = require('node:fs').readFileSync(require.resolve('../../src/jobs/sendPushNotification.job.ts'), 'utf8');
  assert.match(source, /platform: 'IOS',\s*disabledAt: null,[\s\S]*?clientFamily: null,/);
});

// ---- FCM ----

function fcmConfig() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { projectId: 'proj', clientEmail: 'svc@proj.iam.gserviceaccount.com', privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

function fakeFetch(responses) {
  const requests = [];
  return {
    requests,
    fetch: async (url, init) => {
      requests.push({ url, init });
      const next = responses.shift();
      return { status: next.status, text: async () => JSON.stringify(next.body ?? {}) };
    },
  };
}

test('FCM is off unless its flag, outbound notifications and the service account are all present', () => {
  const account = JSON.stringify({ project_id: 'p', client_email: 'e', private_key: 'k' });
  const outbound = { WORKER_OUTBOUND_NOTIFICATIONS_ENABLED: 'true' };
  assert.equal(fcm.isFcmDeliveryEnabled({ ...outbound, FCM_DELIVERY_ENABLED: 'true', FCM_SERVICE_ACCOUNT_JSON: account }), true);
  assert.equal(fcm.isFcmDeliveryEnabled({ WORKER_OUTBOUND_NOTIFICATIONS_ENABLED: 'false', FCM_DELIVERY_ENABLED: 'true', FCM_SERVICE_ACCOUNT_JSON: account }), false);
  assert.equal(fcm.isFcmDeliveryEnabled({ ...outbound, FCM_DELIVERY_ENABLED: 'false', FCM_SERVICE_ACCOUNT_JSON: account }), false);
  assert.equal(fcm.isFcmDeliveryEnabled({ ...outbound, FCM_DELIVERY_ENABLED: 'true', FCM_SERVICE_ACCOUNT_JSON: '{bad' }), false);
  assert.equal(fcm.readFcmConfig({ FCM_SERVICE_ACCOUNT_JSON: account }).projectId, 'p');
});

test('FCM sends the template and a string-encoded destination, and maps dead tokens to unregister', async () => {
  fcm.resetFcmAccessTokenCache();
  const config = fcmConfig();
  const ok = fakeFetch([{ status: 200, body: { access_token: 'at', expires_in: 3600 } }, { status: 200, body: { name: 'projects/proj/messages/1' } }]);
  const sent = await fcm.sendFcmNotification('reg', { title: 'Ask Cozy', body: 'b', destination: { v: 1, kind: 'ASK_HOME' } }, config, ok.fetch);
  assert.deepEqual(sent, { ok: true, messageId: 'projects/proj/messages/1' });
  const message = JSON.parse(ok.requests[1].init.body).message;
  assert.equal(message.token, 'reg');
  assert.equal(message.data.destination, JSON.stringify({ v: 1, kind: 'ASK_HOME' }));
  assert.equal(ok.requests[1].init.headers.authorization, 'Bearer at');

  const dead = fakeFetch([{ status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } }]);
  assert.deepEqual(await fcm.sendFcmNotification('reg', { title: 't', body: 'b' }, config, dead.fetch), { ok: false, status: 404, reason: 'UNREGISTERED', unregister: true });
  const busy = fakeFetch([{ status: 503, body: { error: { status: 'UNAVAILABLE' } } }]);
  assert.equal((await fcm.sendFcmNotification('reg', { title: 't', body: 'b' }, config, busy.fetch)).unregister, false);
});
