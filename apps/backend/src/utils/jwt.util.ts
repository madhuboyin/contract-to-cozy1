// apps/backend/src/utils/jwt.util.ts

import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import { jwtConfig } from '../config/jwt.config';

type TokenType = 'access' | 'refresh';

export interface JWTPayload {
  sessionId?: string;
  userId: string;
  email: string;
  role: string;
  /** Snapshot of User.tokenVersion at the time of issue.
   *  The auth middleware rejects tokens whose version is stale. */
  tokenVersion?: number;
  /** Whether this account has TOTP-MFA configured and active. */
  mfaEnabled?: boolean;
  /** True only when the MFA challenge was completed in this session. */
  mfaVerified?: boolean;
}

export interface RefreshTokenPayload extends JWTPayload {
  tokenType: 'refresh';
  sessionId: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

interface PurposeTokenPayload extends jwt.JwtPayload {
  userId: string;
  email: string;
  purpose: 'email_verification' | 'password_reset' | 'mfa_challenge' | 'mobile_mfa_challenge';
  role?: string;
}

interface VaultShareTokenPayload extends jwt.JwtPayload {
  propertyId: string;
  passwordVersion: string;
  purpose: 'vault_share';
}

const parseBaseAuthPayload = (decoded: jwt.JwtPayload): JWTPayload => {
  const { userId, email, role, tokenVersion, mfaEnabled, mfaVerified } = decoded as any;
  if (typeof userId !== 'string' || typeof email !== 'string' || typeof role !== 'string') {
    throw new Error('Invalid token payload');
  }

  return {
    userId,
    email,
    role,
    tokenVersion: typeof tokenVersion === 'number' ? tokenVersion : undefined,
    mfaEnabled: typeof mfaEnabled === 'boolean' ? mfaEnabled : undefined,
    mfaVerified: typeof mfaVerified === 'boolean' ? mfaVerified : undefined,
  };
};

const parseAccessPayload = (decoded: string | jwt.JwtPayload): JWTPayload => {
  if (typeof decoded === 'string') {
    throw new Error('Invalid token payload');
  }

  const payload = decoded as jwt.JwtPayload;
  if (payload.tokenType !== 'access') {
    throw new Error('Invalid token type');
  }

  const base = parseBaseAuthPayload(payload);
  if (payload.sessionId === undefined) return base;
  if (typeof payload.sessionId !== 'string' || !payload.sessionId) throw new Error('Invalid session');
  return { ...base, sessionId: payload.sessionId };
};

const parseRefreshPayload = (decoded: string | jwt.JwtPayload): RefreshTokenPayload => {
  if (typeof decoded === 'string') {
    throw new Error('Invalid token payload');
  }

  const payload = decoded as jwt.JwtPayload;
  if (payload.tokenType !== 'refresh' || typeof payload.sessionId !== 'string') {
    throw new Error('Invalid token payload');
  }

  return {
    ...parseBaseAuthPayload(payload),
    tokenType: 'refresh',
    sessionId: payload.sessionId,
  };
};

const buildBaseClaims = (payload: JWTPayload): JWTPayload => {
  const { userId, email, role, tokenVersion, mfaEnabled, mfaVerified } = payload;
  if (typeof userId !== 'string' || typeof email !== 'string' || typeof role !== 'string') {
    throw new Error('Invalid token payload');
  }

  return {
    userId,
    email,
    role,
    tokenVersion: typeof tokenVersion === 'number' ? tokenVersion : undefined,
    mfaEnabled: typeof mfaEnabled === 'boolean' ? mfaEnabled : undefined,
    mfaVerified: typeof mfaVerified === 'boolean' ? mfaVerified : undefined,
  };
};

const verifyPurposeToken = (
  token: string,
  secret: string,
  expectedPurpose: PurposeTokenPayload['purpose']
): { userId: string; email: string } => {
  const decoded = jwt.verify(token, secret);
  if (typeof decoded === 'string') {
    throw new Error('Invalid token payload');
  }

  const payload = decoded as jwt.JwtPayload;
  if (
    payload.purpose !== expectedPurpose ||
    typeof payload.userId !== 'string' ||
    typeof payload.email !== 'string'
  ) {
    throw new Error('Invalid token purpose');
  }

  return { userId: payload.userId, email: payload.email };
};


/**
 * Generate access token (FIXED to use ENV variable for signing)
 */
export const generateMobileAccessToken = (payload: JWTPayload, sessionId: string): string =>
  jwt.sign({ ...buildBaseClaims(payload), sessionId, tokenType: 'access' }, jwtConfig.accessToken.secret,
    { expiresIn: jwtConfig.accessToken.expiresIn } as jwt.SignOptions);

export const generateAccessToken = (payload: JWTPayload): string => {
  return jwt.sign(
    { ...buildBaseClaims(payload), tokenType: 'access' as TokenType },
    jwtConfig.accessToken.secret,
    {
      expiresIn: jwtConfig.accessToken.expiresIn,
    } as jwt.SignOptions
  );
};

/**
 * Generate refresh token (FIXED to use ENV variable for signing)
 */
export const generateRefreshToken = (payload: JWTPayload, refreshSessionId: string, mobile = false): string => {
  return jwt.sign(
    {
      ...buildBaseClaims(payload),
      tokenType: 'refresh' as TokenType,
      sessionId: refreshSessionId,
      ...(mobile ? { mobile: true } : {}),
      jti: randomUUID(),
    },
    jwtConfig.refreshToken.secret,
    {
      expiresIn: jwtConfig.refreshToken.expiresIn,
    } as jwt.SignOptions
  );
};

/**
 * Generate both access and refresh tokens
 */
export const generateTokenPair = (payload: JWTPayload, refreshSessionId: string): TokenPair => {
  return {
    accessToken: generateAccessToken(payload),
    refreshToken: generateRefreshToken(payload, refreshSessionId),
  };
};

/**
 * Verify access token (FIXED to use ENV variable for verification)
 */
export const verifyAccessToken = (token: string): JWTPayload => {
  try {
    const decoded = jwt.verify(token, jwtConfig.accessToken.secret);
    return parseAccessPayload(decoded);
  } catch (error) {
    throw new Error('Invalid or expired access token');
  }
};

/**
 * Verify refresh token (FIXED to use ENV variable for verification)
 */
export const verifyRefreshToken = (token: string, mobile = false): RefreshTokenPayload => {
  try {
    const decoded = jwt.verify(token, jwtConfig.refreshToken.secret);
    if (typeof decoded === 'string' || (decoded.mobile === true) !== mobile) throw new Error('Wrong session family');
    return parseRefreshPayload(decoded);
  } catch (error) {
    throw new Error('Invalid or expired refresh token');
  }
};

/**
 * Generate email verification token (Retained original logic for secondary secrets)
 */
export const generateEmailVerificationToken = (userId: string, email: string): string => {
  return jwt.sign(
    { userId, email, purpose: 'email_verification' },
    jwtConfig.emailVerificationToken.secret, 
    { expiresIn: jwtConfig.emailVerificationToken.expiresIn } as jwt.SignOptions
  );
};

/**
 * Verify email verification token
 */
export const verifyEmailVerificationToken = (token: string): { userId: string; email: string } => {
  try {
    return verifyPurposeToken(token, jwtConfig.emailVerificationToken.secret, 'email_verification');
  } catch (error) {
    throw new Error('Invalid or expired email verification token');
  }
};

/**
 * Generate password reset token
 */
export const generatePasswordResetToken = (userId: string, email: string): string => {
  return jwt.sign(
    { userId, email, purpose: 'password_reset' },
    jwtConfig.passwordResetToken.secret,
    { expiresIn: jwtConfig.passwordResetToken.expiresIn } as jwt.SignOptions
  );
};

/**
 * Verify password reset token
 */
export const verifyPasswordResetToken = (token: string): { userId: string; email: string } => {
  try {
    return verifyPurposeToken(token, jwtConfig.passwordResetToken.secret, 'password_reset');
  } catch (error) {
    throw new Error('Invalid or expired password reset token');
  }
};

/**
 * Decode token without verification (useful for debugging)
 */
export const decodeToken = (token: string): jwt.JwtPayload | string | null => {
  return jwt.decode(token);
};

// ---------------------------------------------------------------------------
// MFA helpers
// ---------------------------------------------------------------------------

/**
 * Generate a short-lived (5 min) MFA challenge token.
 * Issued after a successful password check when the account has MFA enabled.
 * Must be exchanged for real tokens via POST /api/auth/mfa/challenge.
 */
export const generateMfaChallengeToken = (
  userId: string,
  email: string,
  role: string,
  mobileVersion?: number
): string => {
  return jwt.sign(
    { userId, email, role, purpose: mobileVersion === undefined ? 'mfa_challenge' : 'mobile_mfa_challenge',
      ...(mobileVersion === undefined ? {} : { tokenVersion: mobileVersion }) },
    jwtConfig.mfaChallengeToken.secret,
    { expiresIn: jwtConfig.mfaChallengeToken.expiresIn } as jwt.SignOptions
  );
};

/**
 * Verify an MFA challenge token and return its payload.
 */
export const verifyMfaChallengeToken = (
  token: string, mobile = false
): { userId: string; email: string; role: string; tokenVersion?: number } => {
  try {
    const decoded = jwt.verify(token, jwtConfig.mfaChallengeToken.secret);
    if (typeof decoded === 'string') throw new Error('Invalid payload');

    const payload = decoded as PurposeTokenPayload;
    if (
      payload.purpose !== (mobile ? 'mobile_mfa_challenge' : 'mfa_challenge') ||
      (mobile && typeof payload.tokenVersion !== 'number') ||
      typeof payload.userId !== 'string' ||
      typeof payload.email  !== 'string' ||
      typeof payload.role   !== 'string'
    ) {
      throw new Error('Invalid token purpose');
    }
    return { userId: payload.userId, email: payload.email, role: payload.role, ...(mobile ? { tokenVersion: payload.tokenVersion } : {}) };
  } catch {
    throw new Error('Invalid or expired MFA challenge token');
  }
};

/**
 * Generate access + refresh token pair with mfaVerified: true.
 * Use this instead of generateTokenPair when the full MFA challenge has
 * been completed.
 */
export const generateMfaVerifiedTokenPair = (
  payload: JWTPayload,
  refreshSessionId: string
): TokenPair => {
  return generateTokenPair({ ...payload, mfaVerified: true }, refreshSessionId);
};

export const generateVaultShareToken = (
  propertyId: string,
  passwordVersion: string,
  expiresIn: string | number = jwtConfig.vaultShareToken.expiresIn
): string => {
  return jwt.sign(
    { propertyId, passwordVersion, purpose: 'vault_share' },
    jwtConfig.vaultShareToken.secret,
    { expiresIn } as jwt.SignOptions
  );
};

export const verifyVaultShareToken = (
  token: string
): { propertyId: string; passwordVersion: string } => {
  try {
    const decoded = jwt.verify(token, jwtConfig.vaultShareToken.secret);
    if (typeof decoded === 'string') throw new Error('Invalid payload');

    const payload = decoded as VaultShareTokenPayload;
    if (
      payload.purpose !== 'vault_share' ||
      typeof payload.propertyId !== 'string' ||
      typeof payload.passwordVersion !== 'string'
    ) {
      throw new Error('Invalid token purpose');
    }

    return { propertyId: payload.propertyId, passwordVersion: payload.passwordVersion };
  } catch {
    throw new Error('Invalid or expired vault share token');
  }
};
