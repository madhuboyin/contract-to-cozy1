import type { RequestHandler } from 'express';
import type { AuthRequest } from '../types/auth.types';
import { APIError } from './error.middleware';
import { logger } from '../lib/logger';
import { MobileRecoverySchema, MobileRecoveryTarget } from '../services/ask/mobileRecovery.contract';
import { currentTarget, operationStatus, recordOutcome, reserveOperation } from '../services/ask/mobileRecovery.service';

function mobileUser(req: AuthRequest) {
  if (!req.user?.mobileSessionId) throw new APIError('Mobile session required.', 403, 'MOBILE_SESSION_REQUIRED');
  return req.user.userId;
}

export const getMobileOperation: RequestHandler = async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await operationStatus(mobileUser(req), req.params.operationId) });
  } catch (err) { next(err); }
};

export const getMobileRevision: RequestHandler = async (req, res, next) => {
  try {
    const target = await currentTarget(mobileUser(req), req.params.kind as MobileRecoveryTarget, req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { revision: target.revision } });
  } catch (err) { next(err); }
};

// Mounted after existing access, upload and scanning middleware. A request
// without the explicit envelope always runs through the original handler.
export function recoverAsk(kind: MobileRecoveryTarget): RequestHandler {
  return async (req: AuthRequest, res, next) => {
    if (req.body?.mobileRecovery === undefined) return next();
    if (!req.user?.mobileSessionId) {
      return next(new APIError('Mobile session required.', 403, 'MOBILE_SESSION_REQUIRED'));
    }
    try {
      const userId = mobileUser(req);
      const { mobileRecovery, ...body } = req.body;
      let envelope = mobileRecovery;
      if (typeof envelope === 'string') {
        try { envelope = JSON.parse(envelope); } catch { envelope = null; }
      }
      const parsed = MobileRecoverySchema.safeParse(envelope);
      if (!parsed.success) throw new APIError('Invalid mobile recovery request.', 400, 'ASK_MOBILE_INVALID');
      const recovery = parsed.data;
      for (const key of ['clientRequestId', 'idempotencyKey']) {
        if (key in body && body[key] !== recovery.operationId) {
          throw new APIError('Request identifiers must match.', 409, 'ASK_MOBILE_CONFLICT');
        }
      }
      const targetId = req.params.executionId ?? req.params.recordId ?? req.params.attachmentId ?? req.params.candidateId ?? null;
      const propertyId = req.params.propertyId ?? body.propertyId ?? (body.scopeKind === 'PROPERTY' ? body.scopeId : null);
      if (propertyId !== null && (typeof propertyId !== 'string' || !propertyId.trim())) {
        throw new APIError('Invalid property.', 400, 'ASK_MOBILE_INVALID');
      }
      const row = await reserveOperation({ kind, path: req.method + ' ' + req.path, userId, recovery,
        targetId, propertyId, body, file: req.file });
      if (!row) {
        const status = await operationStatus(userId, recovery.operationId);
        res.status(202).json({ success: true, data: status });
        return;
      }
      req.body = body;
      if (req.file) res.locals.mobileUploadId = row.resultId;
      // Preserve the controller's live response, including role-based redactions.
      // Only persist the receipt. A lost response is reconciled through a fresh domain read.
      // Note the execution id if the controller returns one; the body itself is never changed.
      let executionId: string | undefined;
      const send = res.json;
      res.json = function noteExecution(data) {
        res.json = send;
        if (typeof data?.data?.executionId === 'string') executionId = data.data.executionId;
        return send.call(res, data);
      };
      // Every response method (json, send, a 204 send()) ends in res.end. Record the outcome,
      // which also releases the revision claim, before the response is flushed, so the client
      // never sees its reply while the claim is still held. The response is sent whether or not
      // the write succeeds; a row left PENDING is released by reserveOperation once stale.
      const end = res.end;
      res.end = function recordThenEnd(this: typeof res, ...args: unknown[]) {
        res.end = end;
        recordOutcome(row, res.statusCode, executionId)
          .catch(() => logger.warn('Mobile Ask outcome could not be recorded'))
          .finally(() => { (end as (...a: unknown[]) => unknown).apply(res, args); });
        return res;
      } as typeof res.end;
      next();
    } catch (err) { next(err); }
  };
}
