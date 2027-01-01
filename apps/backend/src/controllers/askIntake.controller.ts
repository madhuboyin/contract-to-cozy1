import type { NextFunction, Response } from 'express';
import { z } from 'zod';
import type { CustomRequest } from '../types';
import { readLabelOnly } from '../services/inventoryLabelScan.service';
import { contentScanEngine, contentScanStatement } from '../services/contentScan.service';
import {
  ASK_INTAKE_ACCEPTED_TYPES, ASK_INTAKE_CONTRACT_VERSION, ASK_INTAKE_DISCLOSURES, ASK_INTAKE_INSPECTION_REPORT_TYPES, ASK_INTAKE_KIND_OPTIONS, ASK_INTAKE_MAX_BYTES, ASK_INTAKE_SENSITIVITIES,
} from '../services/ask/askIntake.contract';
import {
  analyzeAskIntake, supplyAskIntakeDetail, confirmAskIntakeLabel, discardAskIntake, dismissAskIntakeLabel, getAskIntake, listAskIntakeLabelsWaiting, promoteAskIntake, reviewAskIntakeCandidate, askIntakeVisibilities, stageAskIntakeFile, updateAskIntakeLabel,
  type AskIntakeContext,
} from '../services/ask/askIntake.service';

// Sole Homeowner Interface Phase 7. Routes are property-scoped and gated to CONTRIBUTOR in ask.routes.ts (propertyAuthMiddleware sets the household role).
const kindSchema = z.enum(['WARRANTY', 'RECEIPT', 'INSURANCE_POLICY', 'APPLIANCE_LABEL', 'INSPECTION_REPORT']);
const analyzeSchema = z.object({
  kind: z.union([kindSchema, z.literal('AUTO')]).optional(),
  acknowledgedProcessing: z.boolean().optional(),
  inspection: z.object({ reportType: z.enum(ASK_INTAKE_INSPECTION_REPORT_TYPES), inspectionDate: z.string().trim().min(8).max(40) }).optional(),
});
const reviewSchema = z.object({ action: z.enum(['CONFIRM', 'CORRECT', 'REJECT']), value: z.string().trim().min(1).max(2000).optional() }).refine((v) => v.action !== 'CORRECT' || Boolean(v.value), 'A corrected value is required.');
const detailSchema = z.object({ fieldKey: z.string().trim().min(1).max(60), value: z.string().trim().min(1, 'Enter a value.').max(2000) });
const labelPatchSchema = z.object({
  name: z.string().max(160).nullable().optional(), manufacturer: z.string().max(160).nullable().optional(), modelNumber: z.string().max(160).nullable().optional(),
  serialNumber: z.string().max(160).nullable().optional(), upc: z.string().max(160).nullable().optional(), sku: z.string().max(160).nullable().optional(),
  // The room the item goes into; the draft service checks it belongs to this home.
  roomId: z.string().uuid().nullable().optional(),
});

function context(req: CustomRequest): AskIntakeContext {
  return { propertyId: req.params.propertyId, userId: req.user!.userId, role: req.householdRole! };
}

function badRequest(res: Response, message: string) {
  return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message } });
}

/** With a home, also who this person can let open a file they add there. */
export function getAskIntakeConfigHandler(req: CustomRequest, res: Response) {
  return res.status(200).json({
    success: true,
    data: {
      contractVersion: ASK_INTAKE_CONTRACT_VERSION, acceptedTypes: ASK_INTAKE_ACCEPTED_TYPES, maxBytes: ASK_INTAKE_MAX_BYTES, sensitivities: ASK_INTAKE_SENSITIVITIES,
      ...(req.householdRole ? { visibilities: askIntakeVisibilities(req.householdRole) } : {}),
      kinds: ASK_INTAKE_KIND_OPTIONS.map(({ kind, label, description, acceptsImages, readsWith }) => ({ kind, label, description, acceptsImages, readsWith })),
      reportTypes: ASK_INTAKE_INSPECTION_REPORT_TYPES, disclosures: ASK_INTAKE_DISCLOSURES, safetyChecks: { engine: contentScanEngine(), statement: contentScanStatement() },
    },
  });
}

export async function postAskIntakeFile(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) return badRequest(res, 'Choose a file to add.');
    return res.status(201).json({ success: true, data: await stageAskIntakeFile(context(req), req.file, { reservedId: res.locals?.mobileUploadId, sensitivity: typeof req.body?.sensitivity === 'string' ? req.body.sensitivity : undefined,
      visibility: typeof req.body?.visibility === 'string' ? req.body.visibility : undefined }) });
  } catch (error) { return next(error); }
}

export async function getAskIntakeLabelsWaitingHandler(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(200).json({ success: true, data: await listAskIntakeLabelsWaiting(context(req)) }); } catch (error) { return next(error); }
}

/** What a label says, for the form of an item that exists already. The photo is read here and let go; nothing is saved. */
export async function postAskLabelReading(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) return badRequest(res, 'Choose a photo of the label.');
    if (!req.file.mimetype.startsWith('image/')) return badRequest(res, 'A label has to be a photo.');
    return res.status(200).json({ success: true, data: await readLabelOnly(req.file.buffer) });
  } catch (error) { return next(error); }
}

export async function getAskIntakeHandler(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(200).json({ success: true, data: await getAskIntake(context(req), req.params.recordId) }); } catch (error) { return next(error); }
}

export async function postAskIntakeAnalyze(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const input = analyzeSchema.safeParse(req.body ?? {});
    if (!input.success) return badRequest(res, 'Choose what kind of file this is, and for an inspection its type and date.');
    return res.status(200).json({ success: true, data: await analyzeAskIntake(context(req), req.params.recordId, input.data) });
  } catch (error) { return next(error); }
}

export async function postAskIntakeCandidateReview(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const input = reviewSchema.safeParse(req.body ?? {});
    if (!input.success) return badRequest(res, input.error.issues[0]?.message ?? 'Choose confirm, correct or reject.');
    return res.status(200).json({ success: true, data: await reviewAskIntakeCandidate(context(req), req.params.recordId, req.params.candidateId, input.data) });
  } catch (error) { return next(error); }
}

export async function postAskIntakeDetail(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const input = detailSchema.safeParse(req.body ?? {});
    if (!input.success) return badRequest(res, input.error.issues[0]?.message ?? 'Enter a value.');
    return res.status(201).json({ success: true, data: await supplyAskIntakeDetail(context(req), req.params.recordId, input.data) });
  } catch (error) { return next(error); }
}

export async function postAskIntakePromote(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(201).json({ success: true, data: await promoteAskIntake(context(req), req.params.recordId) }); } catch (error) { return next(error); }
}

export async function patchAskIntakeLabel(req: CustomRequest, res: Response, next: NextFunction) {
  try {
    const input = labelPatchSchema.safeParse(req.body ?? {});
    if (!input.success) return badRequest(res, 'Those label details are not valid.');
    return res.status(200).json({ success: true, data: await updateAskIntakeLabel(context(req), req.params.recordId, input.data) });
  } catch (error) { return next(error); }
}

export async function postAskIntakeLabelConfirm(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(201).json({ success: true, data: await confirmAskIntakeLabel(context(req), req.params.recordId) }); } catch (error) { return next(error); }
}

export async function postAskIntakeLabelDismiss(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(200).json({ success: true, data: await dismissAskIntakeLabel(context(req), req.params.recordId) }); } catch (error) { return next(error); }
}

export async function postAskIntakeDiscard(req: CustomRequest, res: Response, next: NextFunction) {
  try { return res.status(200).json({ success: true, data: await discardAskIntake(context(req), req.params.recordId) }); } catch (error) { return next(error); }
}
