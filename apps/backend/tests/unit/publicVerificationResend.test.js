const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

// POST /api/auth/resend-verification-by-email: an unverified account cannot sign in, so the
// authenticated resend is unreachable for it. The public resend must look identical for every
// account state, never change the account and never return a token.

function stub(path, exports) {
  const id = require.resolve('../../src/' + path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const users = new Map();
const updates = [];
const prisma = {
  user: {
    findUnique: async ({ where }) => users.get(where.email) ?? null,
    update: async args => { updates.push(args); return {}; },
  },
};
const cooldown = new Set();
const redis = {
  set: async (key, _value, ex, seconds, nx) => {
    assert.equal(ex, 'EX'); assert.equal(seconds, 60); assert.equal(nx, 'NX');
    if (cooldown.has(key)) return null;
    cooldown.add(key);
    return 'OK';
  },
};
const deliveries = [];
const audits = [];
let verificationDisabled = false;
stub('lib/prisma', { prisma });
stub('lib/redis', { redis });
stub('lib/logger', { logger: { error() {}, warn() {}, info() {} }, auditLog: (event, userId) => audits.push([event, userId]) });
stub('lib/metrics', { securityTokenReuseTotal: { inc() {} } });
stub('services/notification.service', { NotificationService: { create: async input => deliveries.push(input) } });
stub('config/appConfig', { isEmailVerificationDisabled: () => verificationDisabled });

const { authService } = require('../../src/services/auth.service');
const { AuthController } = require('../../src/controllers/auth.controller');
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

const add = (email, fields) => users.set(email, { id: email, email, emailVerified: false, status: 'PENDING_VERIFICATION', ...fields });
add('pending@example.com');
add('verified@example.com', { emailVerified: true, status: 'ACTIVE' });
add('suspended@example.com', { status: 'SUSPENDED' });
add('inactive@example.com', { status: 'INACTIVE' });

test('every account state gets the same response, and only a pending account is emailed', async () => {
  const responses = [];
  for (const email of ['pending@example.com', 'verified@example.com', 'suspended@example.com', 'inactive@example.com', 'nobody@example.com']) {
    responses.push(await authService.requestVerificationEmailByAddress(email));
  }
  await settle();
  for (const response of responses) {
    assert.deepEqual(response, { message: 'If your account requires verification, a verification email will be sent.' });
  }
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].userId, 'pending@example.com');
  assert.equal(deliveries[0].type, 'EMAIL_VERIFICATION_REQUIRED');
  assert.match(deliveries[0].actionUrl, /verify-email\?token=/);
  assert.deepEqual(audits, [['AUTH_VERIFICATION_RESEND_PUBLIC', 'pending@example.com']]);
  assert.equal(updates.length, 0, 'the public resend never changes the account');
});

test('a repeat within the cooldown is silently dropped, including a differently cased address', async () => {
  const before = deliveries.length;
  users.set('PENDING@example.com', users.get('pending@example.com'));
  const response = await authService.requestVerificationEmailByAddress('PENDING@example.com');
  await settle();
  assert.equal(response.message, 'If your account requires verification, a verification email will be sent.');
  assert.equal(deliveries.length, before);
  cooldown.clear();
  await authService.requestVerificationEmailByAddress('pending@example.com');
  await settle();
  assert.equal(deliveries.length, before + 1);
});

test('with verification disabled nothing is sent and the account is not activated', async () => {
  cooldown.clear();
  verificationDisabled = true;
  const before = deliveries.length;
  try {
    const response = await authService.requestVerificationEmailByAddress('pending@example.com');
    await settle();
    assert.equal(response.message, 'If your account requires verification, a verification email will be sent.');
    assert.equal(deliveries.length, before);
    assert.equal(updates.length, 0);
  } finally { verificationDisabled = false; }
});

test('a delivery failure is not visible to the caller', async () => {
  cooldown.clear();
  const create = require('../../src/services/notification.service').NotificationService.create;
  require('../../src/services/notification.service').NotificationService.create = async () => { throw Error('queue down'); };
  try {
    const response = await authService.requestVerificationEmailByAddress('pending@example.com');
    await settle();
    assert.equal(response.message, 'If your account requires verification, a verification email will be sent.');
  } finally { require('../../src/services/notification.service').NotificationService.create = create; }
});

test('the controller answers 202 with no token', async () => {
  const controller = new AuthController();
  let status; let body;
  const res = { status(code) { status = code; return res; }, json(data) { body = data; return res; } };
  await controller.resendVerificationByEmail({ body: { email: 'nobody@example.com' } }, res, err => { throw err; });
  assert.equal(status, 202);
  assert.deepEqual(body, { success: true, data: { message: 'If your account requires verification, a verification email will be sent.' } });
});

test('the route is public, rate limited by IP and email, and exactly CSRF-exempt', () => {
  const fs = require('node:fs');
  const routes = fs.readFileSync(require.resolve('../../src/routes/auth.routes.ts'), 'utf8');
  const route = routes.slice(routes.indexOf("'/resend-verification-by-email',"));
  const chain = route.slice(0, route.indexOf(');'));
  assert.match(chain, /verificationResendIpLimiter,\s*validateBody\(forgotPasswordSchema\),\s*verificationResendEmailLimiter,\s*authController\.resendVerificationByEmail/);
  assert.doesNotMatch(chain, /authenticate/);
  const csrf = fs.readFileSync(require.resolve('../../src/middleware/csrf.middleware.ts'), 'utf8');
  assert.match(csrf, /'\/auth\/resend-verification-by-email',/);
  // The authenticated resend keeps its existing chain.
  assert.match(routes, /'\/resend-verification',\s*authenticateAllowUnverified,\s*strictRateLimiter,/);
});
