import type { Response } from 'express';
import type { AuthRequest } from '../types/auth.types';
import {
  AskPreferenceSettingSchema,
  SaveAskPreferenceSchema,
  UpdateAskPreferenceSchema,
  parseAskPreferenceValue,
} from '../services/ask/preferenceMemory.contract';
import {
  AskPreferenceMemoryError,
  deleteAllAskPreferenceMemory,
  deleteAskPreferenceMemoryItem,
  getAskPreferenceMemory,
  saveAskPreferenceMemoryItem,
  setAskPreferenceMemoryEnabled,
  updateAskPreferenceMemoryItem,
} from '../services/ask/preferenceMemory.service';

function userId(req: AuthRequest): string {
  if (!req.user?.userId) throw new AskPreferenceMemoryError('AUTH_REQUIRED', 'Authentication required.');
  return req.user.userId;
}

function failure(res: Response, error: unknown) {
  if (error instanceof AskPreferenceMemoryError) {
    const status = error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'ASK_PREFERENCE_NOT_FOUND' ? 404 : 403;
    return res.status(status).json({ success: false, error: { code: error.code, message: error.message } });
  }
  throw error;
}

export async function getAskPreferences(req: AuthRequest, res: Response) {
  try { return res.json({ success: true, data: await getAskPreferenceMemory(userId(req)) }); }
  catch (error) { return failure(res, error); }
}

export async function putAskPreferenceSetting(req: AuthRequest, res: Response) {
  const parsed = AskPreferenceSettingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Choose whether saved preferences are enabled.', details: parsed.error.flatten() } });
  try { return res.json({ success: true, data: await setAskPreferenceMemoryEnabled(userId(req), parsed.data.enabled) }); }
  catch (error) { return failure(res, error); }
}

export async function postAskPreference(req: AuthRequest, res: Response) {
  const parsed = SaveAskPreferenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'This preference cannot be saved.', details: parsed.error.flatten() } });
  try {
    const item = await saveAskPreferenceMemoryItem({
      userId: userId(req), category: parsed.data.category, propertyId: parsed.data.propertyId,
      value: parseAskPreferenceValue(parsed.data.category, parsed.data.value),
    });
    return res.status(201).json({ success: true, data: { item } });
  } catch (error) { return failure(res, error); }
}

export async function patchAskPreference(req: AuthRequest, res: Response) {
  const parsed = UpdateAskPreferenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'This preference cannot be updated.', details: parsed.error.flatten() } });
  try { return res.json({ success: true, data: { item: await updateAskPreferenceMemoryItem(userId(req), req.params.preferenceId, parsed.data.value) } }); }
  catch (error) { return failure(res, error); }
}

export async function deleteAskPreference(req: AuthRequest, res: Response) {
  try { await deleteAskPreferenceMemoryItem(userId(req), req.params.preferenceId); return res.status(204).send(); }
  catch (error) { return failure(res, error); }
}

export async function deleteAskPreferences(req: AuthRequest, res: Response) {
  try { await deleteAllAskPreferenceMemory(userId(req)); return res.status(204).send(); }
  catch (error) { return failure(res, error); }
}

