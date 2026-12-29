import { Router, RequestHandler } from 'express';
import { z } from 'zod';
import { authService } from '../services/auth.service';
import { MfaService } from '../services/mfa.service';
import { useMobileSession } from '../services/mobileSession.service';
import { verifyAccessToken, verifyRefreshToken } from '../utils/jwt.util';
import { loginSchema } from '../utils/validators';
import { validateBody } from '../middleware/validate.middleware';
import { mobileAuthLimiter as limit } from '../middleware/rateLimiter.middleware';
import { APIError } from '../middleware/error.middleware';
import { auditLog } from '../lib/logger';

const router = Router();
const mfa = new MfaService();
const challenge = z.object({ mfaToken: z.string().min(1), code: z.string().regex(/^\d{6}$/) });
const recovery = z.object({ mfaToken: z.string().min(1), recoveryCode: z.string().min(4) });

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/login', limit('login-ip'), validateBody(loginSchema),
  limit('login-account', req => req.body.email.trim().toLowerCase()), async (req, res, next) => {
    try {
      const result = await authService.login(req.body, true);
      if ('mfaRequired' in result) {
        auditLog('AUTH_LOGIN_MFA_REQUIRED', null, { ip: req.ip, mobile: true });
        res.json({ success: true, data: result });
        return;
      }
      auditLog('AUTH_LOGIN_SUCCESS', result.user.id, { ip: req.ip, mobile: true });
      res.json({ success: true, data: { ...result, sessionEstablished: true } });
    } catch (err) {
      auditLog('AUTH_LOGIN_FAILURE', null, { ip: req.ip, mobile: true });
      next(err);
    }
  });

for (const kind of ['totp', 'recovery'] as const) {
  const isCode = kind === 'totp';
  router.post(isCode ? '/mfa/challenge' : '/mfa/challenge/recovery',
    limit(kind + '-ip'), isCode ? validateBody(challenge) : validateBody(recovery),
    limit(kind + '-challenge', req => req.body.mfaToken), async (req, res, next) => {
      try {
        auditLog(isCode ? 'MFA_CHALLENGE_ATTEMPT' : 'MFA_RECOVERY_CHALLENGE_ATTEMPT', null, { ip: req.ip, mobile: true });
        const { mfaToken, code, recoveryCode } = req.body;
        const pair = isCode ? await mfa.verifyChallenge(mfaToken, code, true)
          : await mfa.verifyRecoveryChallenge(mfaToken, recoveryCode, true);
        const user = await authService.getCurrentUser(verifyAccessToken(pair.accessToken).userId);
        res.json({ success: true, data: { ...pair, user, sessionEstablished: true } });
      } catch (err) { next(err); }
    });
}

// Neither access middleware nor cookie fallback is appropriate for a refresh proof.
const refreshProof: RequestHandler = (req, res, next) => {
  const raw = /^Bearer ([^\s,]+)$/.exec(req.headers.authorization ?? '')?.[1];
  const hasCookie = Object.keys(req.cookies ?? {}).some(k => /^(?:__Secure-|__Host-)?ctc\.[ar]t$/.test(k));
  try {
    if (!raw || hasCookie || Object.keys(req.body ?? {}).length) throw new Error();
    res.locals.mobileProof = verifyRefreshToken(raw, true);
  } catch {
    return next(new APIError('Invalid refresh credential', 401, 'INVALID_REFRESH_TOKEN'));
  }
  next();
};

for (const action of ['refresh', 'logout'] as const) {
  router.post('/' + action, limit(action + '-ip'), refreshProof,
    limit(action, req => action === 'refresh' ? req.headers.authorization! : req.res!.locals.mobileProof.sessionId),
    async (req, res, next) => {
      try {
        const data = await useMobileSession(res.locals.mobileProof, req.headers.authorization!.slice(7), action);
        res.json({ success: true, data });
      } catch (err) { next(err); }
    });
}
export default router;
