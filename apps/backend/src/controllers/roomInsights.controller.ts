// apps/backend/src/controllers/roomInsights.controller.ts
import { Response, NextFunction } from 'express';
import { CustomRequest } from '../types';
import { RoomInsightsService } from '../services/roomInsights.service';
import { getRoomTaskStatus as readRoomTaskStatus } from '../services/roomTaskStatus.service';
import { getHomeWeek as readHomeWeek } from '../services/homeWeek.service';
import { getItemCard as readItemCard, getItemCardHistory as readItemCardHistory } from '../services/itemCard.service';
import { analyticsEmitter, AnalyticsEvent, AnalyticsModule, AnalyticsFeature } from '../services/analytics';

const svc = new RoomInsightsService();

export async function getRoomInsights(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const data = await svc.getRoomInsights(propertyId, roomId);

    analyticsEmitter.track({
      eventType: AnalyticsEvent.TOOL_USED,
      userId: req.user?.userId,
      propertyId,
      moduleKey: AnalyticsModule.AI_INSIGHTS,
      featureKey: AnalyticsFeature.ROOM_INSIGHTS,
      metadataJson: { roomId },
    });

    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function getItemCard(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, data: await readItemCard(req.user!.userId, req.params.propertyId, req.params.itemId, req.householdRole!) });
  } catch (err) {
    next(err);
  }
}

export async function getItemCardHistory(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const after = typeof req.query.after === 'string' ? req.query.after : '';
    res.json({ success: true, data: await readItemCardHistory(req.user!.userId, req.params.propertyId, req.params.itemId, req.householdRole!, after) });
  } catch (err) {
    next(err);
  }
}

export async function getHomeWeek(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, data: await readHomeWeek(req.user!.userId, req.params.propertyId) });
  } catch (err) {
    next(err);
  }
}

export async function getRoomTaskStatus(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, data: await readRoomTaskStatus(req.user!.userId, req.params.propertyId) });
  } catch (err) {
    next(err);
  }
}

export async function patchRoomMeta(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const { type, profile, heroImage } = req.body || {};
    const updated = await svc.updateRoomMeta(propertyId, roomId, { type, profile, heroImage });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

export async function updateRoomProfile(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const { profile } = req.body || {};
    const room = await svc.updateRoomProfile(propertyId, roomId, profile);
    res.json({ success: true, data: { room } });
  } catch (err) {
    next(err);
  }
}

export async function listRoomChecklistItems(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const items = await svc.listRoomChecklistItems(propertyId, roomId);
    res.json({ success: true, data: { items } });
  } catch (err) {
    next(err);
  }
}

export async function createRoomChecklistItem(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const item = await svc.createRoomChecklistItem(propertyId, roomId, req.body);
    res.json({ success: true, data: { item } });
  } catch (err) {
    next(err);
  }
}

export async function updateRoomChecklistItem(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId, itemId } = req.params;
    const item = await svc.updateRoomChecklistItem(propertyId, roomId, itemId, req.body);
    res.json({ success: true, data: { item } });
  } catch (err) {
    next(err);
  }
}

export async function deleteRoomChecklistItem(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId, itemId } = req.params;
    await svc.deleteRoomChecklistItem(propertyId, roomId, itemId);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function getRoomTimeline(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const { propertyId, roomId } = req.params;
    const timeline = await svc.getRoomTimeline(propertyId, roomId);
    res.json({ success: true, data: { timeline } });
  } catch (err) {
    next(err);
  }
}
