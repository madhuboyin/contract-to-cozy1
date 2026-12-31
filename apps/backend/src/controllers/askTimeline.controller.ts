import type { NextFunction, Response } from 'express';
import type { CustomRequest } from '../types';
import { homeTimelineItemsNow } from '../services/ask/handlers/homeTimeline.handler';

const yearOf = (value: unknown): number | null => (typeof value === 'string' && /^(?:19|20)\d{2}$/.test(value) ? Number(value) : null);

/** GET /ask/properties/:propertyId/home-timeline?fromYear=&toYear= : what the timeline's events say now. */
export async function getAskHomeTimelineNow(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const fromYear = yearOf(req.query.fromYear);
    const toYear = yearOf(req.query.toYear);
    const years = fromYear !== null && toYear !== null && fromYear <= toYear ? { fromYear, toYear } : null;
    const items = await homeTimelineItemsNow(req.user!.userId, req.params.propertyId, req.householdRole!, years);
    return res.status(200).json({ success: true, data: { items } });
  } catch (error) { return next(error); }
}
