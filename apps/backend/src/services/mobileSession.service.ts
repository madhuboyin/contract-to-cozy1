import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto';
import { disableNativeDevicesForSession } from './pushDevice.service';
import type { RefreshTokenSession } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { securityTokenReuseTotal } from '../lib/metrics';
import { APIError } from '../middleware/error.middleware';
import { generateMobileAccessToken, generateRefreshToken, JWTPayload, RefreshTokenPayload, TokenPair } from '../utils/jwt.util';
import { getRefreshTokenExpiresAt, hashRefreshToken } from '../utils/refresh-session.util';

const revoked = () => new APIError('Sign in again.', 401, 'TOKEN_REVOKED');
const unavailable = () => new APIError('Mobile authentication unavailable.', 503, 'MOBILE_AUTH_UNAVAILABLE');
const graceMs = 45_000;

// Key rotation is independent of JWT signing. Keep the previous version available
// until all workers have switched and the last retry window has closed.
function retryKey(version: string | undefined | null) {
  if (!version || !/^[A-Za-z0-9_]{1,40}$/.test(version)) throw unavailable();
  const value = process.env['MOBILE_RETRY_KEY_' + version];
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw unavailable();
  return { version, key: Buffer.from(value, 'hex') };
}

function bind(id: string, previous: string, current: string, until: Date) {
  return Buffer.from(JSON.stringify([id, previous, current, until.toISOString()]));
}

function readRetry(row: RefreshTokenSession): TokenPair {
  const { key } = retryKey(row.retryKeyVersion);
  try {
    const bytes = Buffer.from(row.retryCiphertext!, 'base64');
    const decrypt = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decrypt.setAAD(bind(row.id, row.previousTokenHash!, row.tokenHash, row.retryExpiresAt!));
    decrypt.setAuthTag(bytes.subarray(12, 28));
    const pair = JSON.parse(Buffer.concat([decrypt.update(bytes.subarray(28)), decrypt.final()]).toString());
    if (hashRefreshToken(pair.refreshToken) !== row.tokenHash) throw revoked();
    return pair;
  } catch {
    throw revoked();
  }
}

function issue(payload: JWTPayload, sessionId: string): TokenPair {
  return {
    accessToken: generateMobileAccessToken(payload, sessionId),
    refreshToken: generateRefreshToken(payload, sessionId, true),
  };
}

function checkAccount(user: { status: string; role: string; tokenVersion: number; mfaEnabled: boolean } | null,
  payload: JWTPayload) {
  if (!user || user.status !== 'ACTIVE' || user.role !== 'HOMEOWNER' ||
      user.tokenVersion !== payload.tokenVersion || user.mfaEnabled !== Boolean(payload.mfaVerified)) throw revoked();
}

export async function createMobileSession(payload: JWTPayload, recoveryCodeHash?: string) {
  retryKey(process.env.MOBILE_RETRY_ACTIVE_VERSION);
  const id = randomUUID();
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: payload.userId },
      select: { status: true, role: true, tokenVersion: true, mfaEnabled: true } });
    checkAccount(user, payload);
    // Consuming a one-time code and establishing the session must commit together.
    if (recoveryCodeHash !== undefined) {
      const consumed = await tx.mfaRecoveryCode.updateMany({
        where: { userId: payload.userId, codeHash: recoveryCodeHash, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) throw new APIError('Invalid recovery code', 401, 'INVALID_RECOVERY_CODE');
    }
    const pair = issue(payload, id);
    await tx.refreshTokenSession.create({ data: {
      id, userId: payload.userId, clientType: 'MOBILE_NATIVE',
      tokenHash: hashRefreshToken(pair.refreshToken), expiresAt: getRefreshTokenExpiresAt(),
    } });
    return pair;
  });
}

export const clearRetry = {
  previousTokenHash: null, retryCiphertext: null, retryKeyVersion: null, retryExpiresAt: null,
};

export async function purgeExpiredRetries() {
  return prisma.refreshTokenSession.updateMany({
    where: { clientType: 'MOBILE_NATIVE', retryExpiresAt: { lte: new Date() } },
    data: clearRetry,
  });
}

// Lock before reading the hash. A concurrent retry must see the committed
// successor, including its encrypted response, or the logout tombstone.
export async function useMobileSession(payload: RefreshTokenPayload, raw: string, action: 'refresh' | 'logout') {
  const incoming = hashRefreshToken(raw);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM refresh_token_sessions
      WHERE id = ${payload.sessionId} AND "userId" = ${payload.userId}
      AND "clientType" = 'MOBILE_NATIVE' FOR UPDATE`;
    const row = await tx.refreshTokenSession.findUnique({ where: { id: payload.sessionId },
      include: { user: { select: { status: true, role: true, tokenVersion: true, mfaEnabled: true, email: true } } } });
    const now = new Date();
    if (!row || row.clientType !== 'MOBILE_NATIVE' || row.userId !== payload.userId) throw revoked();
    if (action === 'logout' && (row.revokedAt || row.expiresAt <= now)) {
      if (!row.revokedAt) await tx.refreshTokenSession.update({ where: { id: row.id }, data: { ...clearRetry, revokedAt: now } });
      return { signedOut: true };
    }
    if (row.revokedAt || row.expiresAt <= now) throw revoked();
    const previous = incoming === row.previousTokenHash && row.retryExpiresAt && row.retryExpiresAt > now;
    if (!previous && row.tokenHash !== incoming) {
      securityTokenReuseTotal.inc({ surface: action === 'logout' ? 'mobile_logout' : 'mobile_refresh' });
      throw new APIError('Sign in again.', 401, 'TOKEN_REPLAY_DETECTED');
    }
    if (action === 'logout') {
      await tx.refreshTokenSession.update({ where: { id: row.id }, data: { ...clearRetry, revokedAt: now } });
      // Phase 0B: retire only the Expo registration bound to this verified session. Never blocks the sign-out.
      await disableNativeDevicesForSession(tx, row.userId, row.id, now);
      return { signedOut: true };
    }
    checkAccount(row.user, payload);
    if (previous) return readRetry(row);

    const pair = issue({ ...payload, email: row.user.email, role: row.user.role }, row.id);
    const tokenHash = hashRefreshToken(pair.refreshToken);
    const retryExpiresAt = new Date(now.getTime() + graceMs);
    const { key, version } = retryKey(process.env.MOBILE_RETRY_ACTIVE_VERSION);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(bind(row.id, incoming, tokenHash, retryExpiresAt));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(pair)), cipher.final()]);
    await tx.refreshTokenSession.update({ where: { id: row.id }, data: {
      tokenHash, expiresAt: getRefreshTokenExpiresAt(now), previousTokenHash: incoming,
      retryExpiresAt, retryKeyVersion: version,
      retryCiphertext: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64'),
    } });
    return pair;
  });
}
