import type { NextFunction, Response } from 'express';
import type { CustomRequest } from '../types';
import { repairReplaceWhatIfPreview } from '../services/ask/repairReplaceWhatIf.service';

const REFUSED = {
  invalid: { status: 400, code: 'ASK_INVALID_REQUEST', message: 'Enter valid numbers: amounts of zero or more, and years between 0 and 40.' },
  missing: { status: 404, code: 'ITEM_NOT_FOUND', message: 'That item is no longer available.' },
  hvac: { status: 409, code: 'REPAIR_REPLACE_WHAT_IF_HVAC', message: 'A heating or cooling system is decided in its own repair or replace decision.' },
} as const;

/** Property-scoped and gated to CONTRIBUTOR in ask.routes.ts. Saves nothing. */
export async function postRepairReplaceWhatIf(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const outcome = await repairReplaceWhatIfPreview(req.user!.userId, req.params.propertyId, req.params.itemId, req.body ?? {});
    if (outcome.kind !== 'ok') {
      const { status, code, message } = REFUSED[outcome.kind];
      return res.status(status).json({ success: false, error: { code, message } });
    }
    return res.status(200).json({ success: true, data: outcome.preview });
  } catch (error) { return next(error); }
}
