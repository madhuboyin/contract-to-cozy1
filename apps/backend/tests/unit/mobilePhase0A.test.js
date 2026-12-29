const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
require('ts-node/register/transpile-only');

function stub(path, exports) {
  const id = require.resolve('../../src/' + path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

process.env.MOBILE_RETRY_ACTIVE_VERSION = 'test';
process.env.MOBILE_RETRY_KEY_test = randomBytes(32).toString('hex');
const user = { id: 'owner', email: 'owner@example.com', role: 'HOMEOWNER', status: 'ACTIVE', tokenVersion: 1, mfaEnabled: false };
const sessions = new Map();
const operations = new Map();
let allowed = true;
let replayCount = 0;
const replaySurfaces = [];
const prisma = {
  $transaction: work => work(prisma),
  $queryRaw: async () => [],
  user: { findUnique: async () => user },
  // Phase 0B: logout retires the Expo registration bound to the session (none in these tests).
  pushDevice: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
  nativePushDelivery: { updateMany: async () => ({ count: 0 }) },
  refreshTokenSession: {
    create: async ({ data }) => sessions.set(data.id, data),
    findUnique: async ({ where }) => ({ ...sessions.get(where.id), user }),
    update: async ({ where, data }) => Object.assign(sessions.get(where.id), data),
  },
  mobileAskOperation: {
    findUnique: async ({ where }) => {
      const key = where.userId_operationId;
      const row = operations.get(key.operationId);
      return row?.userId === key.userId ? row : null;
    },
    create: async ({ data }) => {
      if (operations.has(data.operationId)) throw { code: 'P2002' };
      // revisionClaim is @unique, as in the schema.
      if (data.revisionClaim && [...operations.values()].some(r => r.revisionClaim === data.revisionClaim)) {
        throw { code: 'P2002' };
      }
      const row = { ...data, createdAt: new Date(), state: 'PENDING' };
      operations.set(data.operationId, row);
      return row;
    },
    // Yield like a real database round trip, so ordering against the response is observable.
    update: async ({ where, data }) => {
      await new Promise(resolve => setImmediate(resolve));
      return Object.assign(operations.get(where.userId_operationId.operationId), data);
    },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const row of operations.values()) {
        if (row.revisionClaim === where.revisionClaim && row.state === where.state && row.createdAt < where.createdAt.lt) {
          Object.assign(row, data);
          count++;
        }
      }
      return { count };
    },
  },
  askConfirmationReceipt: { findUnique: async () => null },
  askExecution: {
    findUnique: async () => null,
    findFirst: async () => ({ propertyId: 'home', updatedAt: new Date(1), status: 'NEEDS_CONFIRMATION' }),
  },
};
stub('lib/prisma', { prisma });
stub('lib/metrics', { securityTokenReuseTotal: { inc: labels => { replayCount++; replaySurfaces.push(labels.surface); } } });
stub('services/propertyAccess.service', { resolvePropertyAccess: async () => allowed ? { role: 'OWNER' } : null });
const jwt = require('../../src/utils/jwt.util');
const { createMobileSession, useMobileSession } = require('../../src/services/mobileSession.service');
const { currentTarget, reserveOperation, operationStatus, recordOutcome } = require('../../src/services/ask/mobileRecovery.service');
const { recoverAsk } = require('../../src/middleware/mobileAskRecovery');
const claims = { userId: user.id, email: user.email, role: user.role, tokenVersion: 1 };
const use = (token, action = 'refresh') => useMobileSession(jwt.verifyRefreshToken(token, true), token, action);

test('legacy and mobile MFA, refresh and access tokens are distinct', async () => {
  const legacy = jwt.generateTokenPair(claims, randomUUID());
  assert.equal('sessionId' in jwt.verifyAccessToken(legacy.accessToken), false);
  assert.throws(() => jwt.verifyRefreshToken(legacy.refreshToken, true));
  const challenge = jwt.generateMfaChallengeToken(user.id, user.email, user.role, 1);
  assert.equal(jwt.verifyMfaChallengeToken(challenge, true).tokenVersion, 1);
  assert.throws(() => jwt.verifyMfaChallengeToken(challenge));
  assert.throws(() => jwt.verifyMfaChallengeToken(jwt.generateMfaChallengeToken(user.id, user.email, user.role), true));
  const pair = await createMobileSession(claims);
  assert.throws(() => jwt.verifyRefreshToken(pair.refreshToken));
  assert.throws(() => jwt.verifyRefreshToken(pair.accessToken, true));
  assert.throws(() => jwt.verifyAccessToken(pair.refreshToken));
});

test('three rotations preserve identity, return identical retries and reject older credentials', async () => {
  let pair = await createMobileSession(claims);
  const id = jwt.verifyAccessToken(pair.accessToken).sessionId;
  let predecessor;
  for (let i = 0; i < 3; i++) {
    const previous = pair.refreshToken;
    pair = await use(previous);
    assert.notEqual(pair.refreshToken, previous);
    assert.equal(jwt.verifyRefreshToken(pair.refreshToken, true).sessionId, id);
    assert.equal(jwt.verifyAccessToken(pair.accessToken).sessionId, id);
    assert.ok(!sessions.get(id).retryCiphertext.includes(pair.refreshToken));
    assert.deepEqual(await use(previous), pair);
    if (predecessor) await assert.rejects(use(predecessor), { code: 'TOKEN_REPLAY_DETECTED' });
    predecessor = previous;
  }
  assert.equal(replayCount, 2);
  await use(predecessor, 'logout');
  await use(predecessor, 'logout');
  assert.equal(sessions.get(id).retryCiphertext, null);
  await assert.rejects(use(pair.refreshToken), { code: 'TOKEN_REVOKED' });
});

test('retry rejects corrupted ciphertext, expiry and stale account version', async () => {
  const first = await createMobileSession(claims);
  const row = sessions.get(jwt.verifyAccessToken(first.accessToken).sessionId);
  const second = await use(first.refreshToken);
  row.retryCiphertext = 'invalid';
  await assert.rejects(use(first.refreshToken), { code: 'TOKEN_REVOKED' });
  row.retryExpiresAt = new Date(0);
  await assert.rejects(use(first.refreshToken), { code: 'TOKEN_REPLAY_DETECTED' });
  user.tokenVersion++;
  try { await assert.rejects(use(second.refreshToken), { code: 'TOKEN_REVOKED' }); }
  finally { user.tokenVersion--; }
});

test('ordinary web and unversioned Ask requests run unchanged', () => {
  const middleware = recoverAsk('execution');
  for (const user of [{ userId: 'owner' }, { userId: 'owner', mobileSessionId: 's' }]) {
    const body = { idempotencyKey: 'existing-key', confirmationVersion: 2 };
    let calls = 0;
    middleware({ user, body, id: 'correlation' }, {}, () => calls++);
    assert.equal(calls, 1);
    assert.deepEqual(body, { idempotencyKey: 'existing-key', confirmationVersion: 2 });
  }
});

test('recovery deduplicates racing claims, checks revision, payload and current access', async () => {
  const { revision } = await currentTarget('owner', 'execution', 'e');
  const operationId = randomUUID();
  const binding = { userId: 'owner', kind: 'execution', targetId: 'e', propertyId: 'home',
    path: 'POST /ask/executions/e/confirm', body: { consentConfirmed: true },
    recovery: { version: 1, operationId, expectedRevision: revision } };
  const pair = await Promise.all([reserveOperation(binding), reserveOperation(binding)]);
  assert.equal(pair.filter(Boolean).length, 1);
  await recordOutcome(pair.find(Boolean), 200, 'e');
  assert.equal((await operationStatus('owner', operationId)).state, 'ACCEPTED');
  await assert.rejects(reserveOperation({ ...binding, body: { consentConfirmed: false } }), { statusCode: 409 });
  await assert.rejects(reserveOperation({ ...binding, recovery: { operationId: randomUUID(), expectedRevision: 'old' } }), { statusCode: 409 });
  await assert.rejects(operationStatus('other', operationId), { statusCode: 404 });
  allowed = false;
  try { await assert.rejects(operationStatus('owner', operationId), { statusCode: 404 }); }
  finally { allowed = true; }
});

test('mobile MFA and password issuance bind current account version and fail closed without keys', async () => {
  user.mfaEnabled = true;
  const verified = { ...claims, mfaEnabled: true, mfaVerified: true };
  let consumed = false;
  prisma.mfaRecoveryCode = { updateMany: async () => {
    if (consumed) return { count: 0 };
    consumed = true;
    return { count: 1 };
  } };
  try {
    const totp = await createMobileSession(verified);
    const recovery = await createMobileSession(verified, 'one-time');
    for (const pair of [totp, recovery]) {
      const access = jwt.verifyAccessToken(pair.accessToken);
      assert.equal(access.sessionId, jwt.verifyRefreshToken(pair.refreshToken, true).sessionId);
      assert.equal(access.mfaVerified, true);
      assert.equal(jwt.verifyAccessToken((await use(pair.refreshToken)).accessToken).mfaVerified, true);
    }
    await assert.rejects(createMobileSession(verified, 'one-time'), { code: 'INVALID_RECOVERY_CODE' });
    await assert.rejects(createMobileSession(claims), { code: 'TOKEN_REVOKED' });
    delete process.env.MOBILE_RETRY_ACTIVE_VERSION;
    await assert.rejects(createMobileSession(verified), { code: 'MOBILE_AUTH_UNAVAILABLE' });
    // Retired versions can decrypt in-window retries until their key is removed.
    const key = process.env.MOBILE_RETRY_KEY_test;
    delete process.env.MOBILE_RETRY_KEY_test;
    try { await assert.rejects(use(recovery.refreshToken), { code: 'MOBILE_AUTH_UNAVAILABLE' }); }
    finally { process.env.MOBILE_RETRY_KEY_test = key; }
  } finally {
    user.mfaEnabled = false;
    process.env.MOBILE_RETRY_ACTIVE_VERSION = 'test';
  }
});

test('mobile routes return no cookies and accept refresh-only logout without opening a socket', async () => {
  stub('lib/logger', { auditLog() {}, logger: { warn() {} } });
  stub('lib/redis', { redis: {} });
  stub('services/notification.service', { NotificationService: class {} });
  stub('utils/password.util', { comparePassword: async () => true });
  stub('config/appConfig', { isEmailVerificationDisabled: () => false });
  stub('middleware/rateLimiter.middleware', { mobileAuthLimiter: () => (_req, _res, next) => next() });
  const router = require('../../src/routes/mobileAuth.routes').default;
  const post = (url, body, headers = {}, cookies = {}) => new Promise((resolve, reject) => {
    const req = { method: 'POST', url, body, headers, cookies };
    const res = { locals: {}, set() {}, json: resolve, cookie: () => reject(Error('Unexpected cookie')) };
    req.res = res;
    router.handle(req, res, err => reject(err ?? Error('unhandled route')));
  });
  Object.assign(user, { emailVerified: true, createdAt: new Date() });
  const login = await post('/login', { email: user.email, password: 'mock' });
  assert.equal(login.data.sessionEstablished, true);
  const proof = token => ({ authorization: 'Bearer ' + token });
  await assert.rejects(post('/refresh', {}, proof(login.data.accessToken)), { statusCode: 401 });
  await assert.rejects(post('/refresh', {}, proof(login.data.refreshToken), { 'ctc.rt': 'legacy' }), { statusCode: 401 });
  await assert.rejects(post('/logout', { refreshToken: login.data.refreshToken }), { statusCode: 401 });
  const refreshed = await post('/refresh', {}, proof(login.data.refreshToken));
  const fresh = proof(refreshed.data.refreshToken);
  assert.equal((await post('/logout', {}, fresh)).data.signedOut, true);
  await assert.rejects(post('/refresh', {}, fresh), { code: 'TOKEN_REVOKED' });
});

test('multipart recovery fingerprints bytes and refuses unverified opt-in', async () => {
  const operationId = randomUUID();
  const upload = { userId: 'owner', kind: 'attachment', path: 'POST /ask/attachments', targetId: null,
    propertyId: 'home', body: { scopeKind: 'PROPERTY', scopeId: 'home' }, recovery: { version: 1, operationId },
    file: { buffer: Buffer.from('first'), mimetype: 'image/jpeg', originalname: 'camera.jpg' } };
  assert.ok((await reserveOperation(upload)).resultId);
  assert.equal(await reserveOperation(upload), null);
  upload.file.buffer = Buffer.from('second');
  await assert.rejects(reserveOperation(upload), { statusCode: 409 });
  let refusal;
  await recoverAsk('attachment')({ user: { userId: 'owner' }, body: { mobileRecovery: upload.recovery } },
    {}, err => { refusal = err; });
  assert.equal(refusal.statusCode, 403);
});

test('lost confirmation response reconciles against a completed domain receipt without a second write', async () => {
  const operationId = randomUUID();
  const { revision } = await currentTarget('owner', 'execution', 'claimed');
  const binding = { userId: 'owner', kind: 'execution', targetId: 'claimed', propertyId: 'home',
    path: 'POST /ask/executions/claimed/confirm', body: { consentConfirmed: true },
    recovery: { version: 1, operationId, expectedRevision: revision } };
  const row = await reserveOperation(binding);
  row.createdAt = new Date(0);
  assert.equal((await operationStatus('owner', operationId)).state, 'UNKNOWN');
  prisma.askConfirmationReceipt.findUnique = async ({ where }) => {
    assert.deepEqual(where.executionId_idempotencyKey, { executionId: 'claimed', idempotencyKey: operationId });
    return { status: 'COMPLETED' };
  };
  assert.equal((await operationStatus('owner', operationId)).state, 'ACCEPTED');
  assert.equal(await reserveOperation(binding), null);
});

// As in Express, json() and send() both finish through res.end; a 204 send() never touches json.
function fakeResponse() {
  const res = new EventEmitter();
  Object.assign(res, {
    statusCode: 200, locals: {}, set() {},
    status(code) { res.statusCode = code; return res; },
    json(data) { res.body = data; return res.send(); },
    send() { return res.end(); },
    end() { res.emit('finish'); return res; },
  });
  return res;
}
const run = (middleware, req, res) =>
  new Promise((resolve, reject) => middleware(req, res, err => (err ? reject(err) : resolve())));
const finished = res => new Promise(resolve => res.once('finish', resolve));
const settle = () => new Promise(resolve => setImmediate(resolve));

test('a 204 response records its outcome and releases the revision claim', async () => {
  const { revision } = await currentTarget('owner', 'execution', 'events');
  const mobile = { userId: 'owner', mobileSessionId: 's' };
  const request = operationId => ({ user: mobile, params: { executionId: 'events' }, method: 'POST', path: '/ask/executions/events/captures/events',
    body: { propertyId: 'home', event: 'FIELD_FOCUSED', mobileRecovery: { version: 1, operationId, expectedRevision: revision } } });
  for (let i = 0; i < 2; i++) {
    const operationId = randomUUID();
    const req = request(operationId);
    const res = fakeResponse();
    await new Promise((resolve, reject) => recoverAsk('execution')(req, res, err => (err ? reject(err) : resolve())));
    res.status(204).send();
    await settle();
    const status = await operationStatus('owner', operationId);
    assert.equal(status.state, 'ACCEPTED');
    assert.equal(status.httpStatus, 204);
  }
  // The second event reused the unchanged revision, so the first claim must have been released.
  assert.ok([...operations.values()].every(row => row.revisionClaim !== revision));
});

test('an abandoned reservation releases its claim once stale; a live claim still conflicts', async () => {
  const { revision } = await currentTarget('owner', 'execution', 'abandoned');
  const binding = operationId => ({ userId: 'owner', kind: 'execution', targetId: 'abandoned', propertyId: 'home',
    path: 'POST /ask/executions/abandoned/feedback', body: { useful: true },
    recovery: { version: 1, operationId, expectedRevision: revision } });
  const live = await reserveOperation(binding(randomUUID()));
  await assert.rejects(reserveOperation(binding(randomUUID())), { statusCode: 409 });
  live.createdAt = new Date(Date.now() - 121_000);
  const next = await reserveOperation(binding(randomUUID()));
  assert.ok(next, 'the stale claim was released and the new operation reserved');
  assert.equal(live.state, 'UNKNOWN');
  assert.equal(live.revisionClaim, null);
  assert.equal((await operationStatus('owner', live.operationId)).state, 'UNKNOWN');
});

test('logout of an expired native session is an idempotent no-op', async () => {
  const pair = await createMobileSession(claims);
  const row = sessions.get(jwt.verifyAccessToken(pair.accessToken).sessionId);
  row.expiresAt = new Date(Date.now() - 1000);
  assert.deepEqual(await use(pair.refreshToken, 'logout'), { signedOut: true });
  assert.ok(row.revokedAt);
  assert.deepEqual(await use(pair.refreshToken, 'logout'), { signedOut: true });
  await assert.rejects(use(pair.refreshToken), { code: 'TOKEN_REVOKED' });
});

test('retry and regenerate record the new execution, not the prior target', async () => {
  for (const action of ['retry', 'regenerate']) {
    const { revision } = await currentTarget('owner', 'execution', 'prior-' + action);
    const operationId = randomUUID();
    const req = { user: { userId: 'owner', mobileSessionId: 's' }, params: { executionId: 'prior-' + action }, method: 'POST',
      path: '/ask/executions/prior-' + action + '/' + action,
      body: { propertyId: 'home', mobileRecovery: { version: 1, operationId, expectedRevision: revision } } };
    const res = fakeResponse();
    await run(recoverAsk('execution'), req, res);
    const done = finished(res);
    res.status(201).json({ success: true, data: { executionId: 'new-' + action } });
    await done;
    const status = await operationStatus('owner', operationId);
    assert.equal(status.resourceId, 'new-' + action);
    assert.equal(status.state, 'ACCEPTED');
  }
});

test('the claim is released before the response is flushed, so a back-to-back action never 409s', async () => {
  const { revision } = await currentTarget('owner', 'execution', 'rapid');
  const send = async operationId => {
    const req = { user: { userId: 'owner', mobileSessionId: 's' }, params: { executionId: 'rapid' }, method: 'POST',
      path: '/ask/executions/rapid/feedback',
      body: { propertyId: 'home', useful: true, mobileRecovery: { version: 1, operationId, expectedRevision: revision } } };
    const res = fakeResponse();
    await run(recoverAsk('execution'), req, res);
    const atFlush = finished(res).then(() => operations.get(operationId));
    res.status(200).json({ success: true, data: {} });
    return atFlush;
  };
  const first = await send(randomUUID());
  // At the moment the client receives the reply, the outcome is already recorded.
  assert.equal(first.state, 'ACCEPTED');
  assert.equal(first.revisionClaim, null);
  // The next action, sent immediately with the unchanged revision, reserves cleanly.
  const second = await send(randomUUID());
  assert.equal(second.state, 'ACCEPTED');
});

test('a stale-token logout is reported as a logout replay, not a refresh replay', async () => {
  const pair = await createMobileSession(claims);
  const second = await use(pair.refreshToken);
  await use(second.refreshToken);
  replaySurfaces.length = 0;
  await assert.rejects(use(pair.refreshToken, 'logout'), { code: 'TOKEN_REPLAY_DETECTED' });
  await assert.rejects(use(pair.refreshToken), { code: 'TOKEN_REPLAY_DETECTED' });
  assert.deepEqual(replaySurfaces, ['mobile_logout', 'mobile_refresh']);
});
