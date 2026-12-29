const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Regression: rotation used to sign the new refresh token with a freshly
// generated session id that was never persisted, so the second refresh of any
// session failed with TOKEN_REVOKED. Rotation must keep the session id.

function stub(relativePath, exports) {
  const resolved = require.resolve(relativePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

function createHarness() {
  const state = {
    user: { id: 'user-1', email: 'owner@example.com', role: 'HOMEOWNER', status: 'ACTIVE', tokenVersion: 0 },
    sessions: [],
  };
  const reuseMetric = [];

  const prisma = {
    user: {
      findUnique: async ({ where }) => (where.id === state.user.id ? { ...state.user } : null),
    },
    refreshTokenSession: {
      updateMany: async ({ where, data }) => {
        const row = state.sessions.find(
          (s) =>
            s.id === where.id &&
            s.userId === where.userId &&
            s.tokenHash === where.tokenHash &&
            s.revokedAt === null &&
            s.expiresAt > where.expiresAt.gt,
        );
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      findUnique: async ({ where }) => {
        const row = state.sessions.find((s) => s.id === where.id);
        return row ? { ...row } : null;
      },
    },
  };

  stub('../../src/lib/prisma.ts', { prisma });
  stub('../../src/lib/logger.ts', {
    auditLog: () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  });
  stub('../../src/lib/metrics.ts', { securityTokenReuseTotal: { inc: (labels) => reuseMetric.push(labels) } });
  stub('../../src/services/notification.service.ts', { NotificationService: class {} });

  const servicePath = require.resolve('../../src/services/auth.service.ts');
  delete require.cache[servicePath];
  const { AuthService } = require('../../src/services/auth.service.ts');
  const { issueRefreshSessionTokenPair } = require('../../src/utils/refresh-session.util.ts');
  const { verifyRefreshToken } = require('../../src/utils/jwt.util.ts');

  // Simulate login: persist the session exactly as AuthService.login does.
  const issued = issueRefreshSessionTokenPair({
    userId: state.user.id,
    email: state.user.email,
    role: state.user.role,
    tokenVersion: state.user.tokenVersion,
  });
  state.sessions.push({
    id: issued.sessionId,
    userId: state.user.id,
    tokenHash: issued.tokenHash,
    expiresAt: issued.expiresAt,
    revokedAt: null,
  });

  return { state, reuseMetric, service: new AuthService(), loginTokens: issued.tokens, loginSessionId: issued.sessionId, verifyRefreshToken };
}

test('a session survives consecutive refreshes and keeps its id', async () => {
  const { service, loginTokens, loginSessionId, verifyRefreshToken, state } = createHarness();

  let current = loginTokens.refreshToken;
  const seen = new Set([current]);
  for (let i = 0; i < 3; i += 1) {
    const rotated = await service.refreshToken(current);
    assert.equal(verifyRefreshToken(rotated.refreshToken).sessionId, loginSessionId);
    assert.ok(!seen.has(rotated.refreshToken), 'each rotation issues a new refresh token');
    seen.add(rotated.refreshToken);
    current = rotated.refreshToken;
  }
  assert.equal(state.sessions.length, 1, 'rotation never creates a second session row');
});

test('replaying a rotated-out token is still rejected as replay', async () => {
  const { service, loginTokens, reuseMetric } = createHarness();

  await service.refreshToken(loginTokens.refreshToken);
  await assert.rejects(
    () => service.refreshToken(loginTokens.refreshToken),
    (error) => error.code === 'TOKEN_REPLAY_DETECTED',
  );
  assert.equal(reuseMetric.length, 1);
});

test('a revoked session cannot be refreshed', async () => {
  const { service, loginTokens, state } = createHarness();

  const rotated = await service.refreshToken(loginTokens.refreshToken);
  state.sessions[0].revokedAt = new Date();
  await assert.rejects(
    () => service.refreshToken(rotated.refreshToken),
    (error) => error.code === 'TOKEN_REVOKED',
  );
});
