// apps/backend/src/controllers/inventoryRoomScan.controller.ts
import { CustomRequest } from '../types';
import { APIError } from '../middleware/error.middleware';
import { RoomScanService } from '../services/roomScan/roomScan.service';
import { NextFunction, Response } from 'express';
import { analyticsEmitter, AnalyticsEvent, AnalyticsModule, AnalyticsFeature } from '../services/analytics';

const svc = new RoomScanService();

function pickUploadedFiles(req: CustomRequest): Express.Multer.File[] {
  const direct = ((req as any).files as Express.Multer.File[]) || [];
  if (Array.isArray(direct) && direct.length) return direct;

  const obj = (req as any).files as Record<string, Express.Multer.File[]> | undefined;
  const fromImages = obj?.images || obj?.image || [];
  return Array.isArray(fromImages) ? fromImages : [];
}

export async function startRoomScan(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const propertyId = req.params.propertyId;
    const roomId = req.params.roomId;
    const userId = req.user?.userId;

    if (!userId) throw new APIError('Authentication required', 401, 'AUTH_REQUIRED');

    const files = pickUploadedFiles(req);
    if (files.length < 3 || files.length > 10) {
      throw new APIError('Upload 3–10 room photos.', 400, 'ROOM_SCAN_IMAGE_COUNT_INVALID');
    }
    const out = await svc.runRoomScan({ propertyId, roomId, userId, files });

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId,
      propertyId,
      moduleKey: AnalyticsModule.INVENTORY,
      featureKey: AnalyticsFeature.INVENTORY_SCAN,
      metadataJson: { actionType: 'room_scan', roomId, draftCount: (out.drafts || []).length },
    });

    // ✅ IMPORTANT: return APISuccess envelope for frontend APIClient.post()
    return res.json({
      success: true,
      data: {
        sessionId: out.sessionId,
        status: out.status,
        drafts: out.drafts || [],
        images: (out as any).images || [],
        warning: 'warning' in out ? out.warning : undefined,
      },     
    });
  } catch (err) {
    next(err);
  }
}

export async function getRoomScanSession(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const propertyId = req.params.propertyId;
    const roomId = req.params.roomId;
    const sessionId = req.params.sessionId;
    const userId = req.user?.userId;

    if (!userId) throw new APIError('Authentication required', 401, 'AUTH_REQUIRED');

    const out = await svc.getSession({ propertyId, roomId, sessionId, userId });

    return res.json({
      success: true,
      data: out,
    });
  } catch (err) {
    next(err);
  }
}

export async function listRoomScanSessions(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const propertyId = req.params.propertyId;
    const roomId = req.params.roomId;
    const userId = req.user?.userId;

    if (!userId) throw new APIError('Authentication required', 401, 'AUTH_REQUIRED');

    const limit =
      typeof req.query.limit === 'string' && req.query.limit.trim()
        ? Number(req.query.limit)
        : 12;

    const sessions = await svc.listRoomSessions({
      propertyId,
      roomId,
      userId,
      limit,
    });

    analyticsEmitter.track({
      eventType: AnalyticsEvent.TOOL_USED,
      userId,
      propertyId,
      moduleKey: AnalyticsModule.INVENTORY,
      featureKey: AnalyticsFeature.INVENTORY_SCAN,
      metadataJson: { roomId, count: sessions.length },
    });

    return res.json({
      success: true,
      data: { sessions },
    });
  } catch (err) {
    next(err);
  }
}
