// apps/backend/src/controllers/pushDevice.controller.ts
import { Response } from 'express';
import { AuthRequest } from '../types';
import { logger } from '../lib/logger';
import {
  registerDevice,
  unregisterDevice,
  listDevices,
  PushDeviceConflictError,
} from '../services/pushDevice.service';
import type {
  RegisterPushDeviceInput,
  UnregisterPushDeviceInput,
} from '../validators/pushDevice.validators';

export const registerPushDevice = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const device = await registerDevice(userId, req.body as RegisterPushDeviceInput, req.user!.mobileSessionId);
    res.status(201).json({ success: true, data: device });
  } catch (error) {
    if (error instanceof PushDeviceConflictError) {
      return res.status(409).json({ success: false, message: error.message, error: { code: error.code } });
    }
    logger.error({ err: error }, 'Error registering push device');
    res.status(500).json({ success: false, message: 'Failed to register the device.' });
  }
};

export const unregisterPushDevice = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    await unregisterDevice(userId, req.body as UnregisterPushDeviceInput, req.user!.mobileSessionId);
    res.json({ success: true, data: { message: 'Device unregistered.' } });
  } catch (error) {
    logger.error({ err: error }, 'Error unregistering push device');
    res.status(500).json({ success: false, message: 'Failed to unregister the device.' });
  }
};

export const getPushDevices = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const devices = await listDevices(userId, req.user!.mobileSessionId);
    res.json({ success: true, data: { devices } });
  } catch (error) {
    logger.error({ err: error }, 'Error listing push devices');
    res.status(500).json({ success: false, message: 'Failed to load devices.' });
  }
};
