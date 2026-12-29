import type { RequestHandler } from 'express';
import type { AuthRequest } from '../types/auth.types';
import { APIError } from './error.middleware';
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
      const send = res.json;
      res.json = function receipt(data) {
        res.json = send;
        const executionId = typeof data?.data?.executionId === 'string' ? data.data.executionId : undefined;
        recordOutcome(row, res.statusCode, executionId)
          .then(() => { send.call(res, data); })
          .catch(next);
        return res;
      };
      next();
    } catch (err) { next(err); }
  };
}
