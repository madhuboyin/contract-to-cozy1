// apps/backend/src/controllers/nativePush.controller.ts
// Mobile app Phase 0B: Expo-only push settings. Every handler requires a verified native session.
import { Response } from 'express';
import { AuthRequest } from '../types';
import { logger } from '../lib/logger';
import {
  getNativePushConsent,
  setNativePushConsent,
  getNativeRefinancePreference,
  setNativeRefinancePreference,
  NativeRefinancePreferenceError,
} from '../services/nativePush/nativePushSettings.service';

function requireNative(req: AuthRequest, res: Response): string | null {
  if (!req.user?.mobileSessionId) {
    res.status(403).json({ success: false, message: 'Available in the Ask Cozy app only.', error: { code: 'NATIVE_SESSION_REQUIRED' } });
    return null;
  }
  return req.user.userId;
}

export const getConsent = async (req: AuthRequest, res: Response) => {
  const userId = requireNative(req, res);
  if (!userId) return;
  try {
    res.json({ success: true, data: await getNativePushConsent(userId) });
  } catch (error) {
    logger.error({ err: error }, 'Error reading native push consent');
    res.status(500).json({ success: false, message: 'Failed to load notification consent.' });
  }
};

export const putConsent = async (req: AuthRequest, res: Response) => {
  const userId = requireNative(req, res);
  if (!userId) return;
  try {
    res.json({ success: true, data: await setNativePushConsent(userId, req.body.granted === true) });
  } catch (error) {
    logger.error({ err: error }, 'Error updating native push consent');
    res.status(500).json({ success: false, message: 'Failed to update notification consent.' });
  }
};

export const getRefinancePreference = async (req: AuthRequest, res: Response) => {
  const userId = requireNative(req, res);
  if (!userId) return;
  try {
    res.json({ success: true, data: await getNativeRefinancePreference(userId, req.params.propertyId) });
  } catch (error) {
    logger.error({ err: error }, 'Error reading native refinance preference');
    res.status(500).json({ success: false, message: 'Failed to load refinance alerts.' });
  }
};

export const putRefinancePreference = async (req: AuthRequest, res: Response) => {
  const userId = requireNative(req, res);
  if (!userId) return;
  try {
    res.json({ success: true, data: await setNativeRefinancePreference(userId, req.params.propertyId, req.body) });
  } catch (error) {
    if (error instanceof NativeRefinancePreferenceError) {
      return res.status(409).json({ success: false, message: error.message, error: { code: error.code } });
    }
    logger.error({ err: error }, 'Error updating native refinance preference');
    res.status(500).json({ success: false, message: 'Failed to update refinance alerts.' });
  }
};
