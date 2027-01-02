import { askWorkloadGate, selectWorkloadClasses, workloadRefusalMessage } from '../services/ask/transport/workloadLimits';
import { abortActiveAskExecution, registerActiveAskAbort } from '../services/ask/transport/activeAbortRegistry';
import { readAskOperationalControls } from '../config/askOperationalControls';
import { prisma } from '../lib/prisma';
import { askWorkloadRefusalsTotal } from '../lib/metrics';
import { loadAskTargetSelection } from '../services/ask/askTargetSelectors';
import type { NextFunction, Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../types/auth.types';
import { AskSessionBulkActionRequestSchema, AskSessionSearchRequestSchema, AskSessionUpdateRequestSchema, ContinueAskExecutionSchema, CreateAskExecutionRequestSchema, EditAskConfirmationSchema, RecordAskCaptureEventSchema, RequestAskCorrectionSchema, ResolveAskExecutionPropertySchema, RetryAskExecutionSchema, RegenerateAskExecutionSchema, SubmitAskCaptureRequestSchema, SubmitAskClarificationSchema, SubmitAskConfirmationSchema, SubmitAskFeedbackSchema, SubmitHomeActionUsefulnessFeedbackSchema, DismissSuggestedActionSchema, SUGGESTED_NEXT_ACTION_ID_PATTERN } from '../productFramework/ask/ask.contract';
import { getAskRecordIndex } from '../services/ask/askRecordIndex.service';
import { getAskRecordExportReview } from '../services/ask/askRecordExportReview.service';
import { listAskNotifications, openAskNotification, setAskNotificationDismissed, setAskNotificationRead, AskNotificationInvalidRequestError, AskNotificationNotFoundError } from '../services/ask/askNotificationInbox.service';
import { getAskNotificationSettings, updateAskNotificationCategory, updateAskNotificationQuietHours, setAskNotificationConsent, AskNotificationSettingsError } from '../services/ask/askNotificationSettings.service';
import { searchAsk, AskSearchInvalidRequestError } from '../services/ask/askSearch.service';
import { getAskSavedPage, resolveAskSavedArtifactForUser, setAskSavedArchive, AskSavedInvalidRequestError } from '../services/ask/askSaved.service';
import { getAskWorkPage, resolveAskWorkForUser, AskWorkInvalidRequestError } from '../services/ask/askWork.service';
import { getAskRecordCollectionPage, AskRecordSectionUnavailableError } from '../services/ask/askRecordCollections.service';
import { getAskRecordDetail } from '../services/ask/askRecordDetail.service';
import { archiveAskSessionsForUser, cancelAskExecution, confirmAskExecution, continueAskExecution, createAskExecution, editAskConfirmation, getAskExecution, getAskPendingWork, getAskSession, getAskSessionLifecycleMode, getConciergeHome, getRecentAskSessions, updateAskSessionForUser, recordAskCaptureEvent, recordAskCaptureFailure, refreshAskExecutionAfterConflict, requestAskCorrection, resolveAskExecutionProperty, retryAskExecution, regenerateAskExecution, submitAskCapture, submitAskClarification, submitAskExecutionFeedback, submitHomeActionUsefulnessFeedback } from '../services/ask/askOrchestrator.service';
import { deleteAskSessionForUser, deleteAskSessionsForUser } from '../services/ask/askRetention.service';
import { dismissSuggestedAction, DismissSuggestedActionError } from '../services/ask/suggestedActions/dismissSuggestedAction';
import {
  PropertyContextCaptureValidationError,
  PropertyContextIdempotencyConflictError,
  PropertyContextVersionConflictError,
} from '../modules/propertyContext/application/captureFeatureContext';
import { getRefinanceRateMonitor, updateRefinanceRateMonitorStatus } from '../refinanceRadar/refinanceRateMonitor.service';
import { RefinanceRateMonitorStatus } from '@prisma/client';

function sendAskDependencyError(res: Response, error: unknown): Response | null {
  const sourceCode = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
  if (sourceCode === 'AI_TIMEOUT') return res.status(503).json({ success: false, error: { code: 'ASK_DEPENDENCY_UNAVAILABLE', message: 'Ask timed out while contacting its guidance provider. Record-based operations remain available.' } });
  if (sourceCode === 'AI_CIRCUIT_OPEN' || sourceCode === 'AI_UPSTREAM_ERROR' || sourceCode === 'AI_EMPTY_RESPONSE') return res.status(503).json({ success: false, error: { code: 'ASK_MODEL_UNAVAILABLE', message: 'Generated guidance is temporarily unavailable. Record-based Ask operations remain available.' } });
  return null;
}

/**
 * An AbortSignal that fires when the client closes the connection before the response has finished. `release` detaches the listener once the
 * handler has its result, so a normal close after the response never aborts anything.
 */
export function requestStopSignal(res: Response, activeContext?: { userId: string; executionId?: string | null }): { signal: AbortSignal; release: () => void } {
  const controller = new AbortController();
  const onClose = () => { if (!res.writableFinished) controller.abort(); };
  res.once('close', onClose);
  const unregister = activeContext ? registerActiveAskAbort(activeContext.userId, controller, activeContext.executionId) : null;
  return {
    signal: controller.signal,
    release: () => {
      res.off('close', onClose);
      unregister?.();
    },
  };
}

async function hasLiveSessionAttachment(userId: string, sessionId?: string | null): Promise<boolean> {
  if (!sessionId) return false;
  const count = await prisma.askChatAttachment.count({
    where: { userId, sessionId, state: { in: ['READY', 'ANALYZED'] }, deleteAfter: { gt: new Date() } },
  }).catch(() => 0);
  return count > 0;
}

function mayUseRuntimeModel(hasAttachments: boolean): boolean {
  const controls = readAskOperationalControls();
  const visionEnabled = hasAttachments
    && process.env.ASK_VISION_ANALYSIS_ENABLED === 'true'
    && process.env.ASK_VISION_ANALYSIS_KILL_SWITCH !== 'true'
    && process.env.ASK_VISION_PROVIDER_TERMS_RECORDED === 'true'
    && process.env.ASK_VISION_HOMEOWNER_IMAGE_APPROVED === 'true';
  return Boolean(
    controls.understandingPlannerEnabled
    || controls.askConversationalCaptureEnabled
    || controls.remoteGenerationEnabled
    || visionEnabled,
  );
}

function isMultiClauseRequest(message: string): boolean {
  return /\b(?:and also|and what|and how|and are|and do|as well as)\b|[?;].{8,}[?]/i.test(message);
}

async function resolveExecutionWorkloadContext(userId: string, executionId: string): Promise<{ propertyId: string | null; hasAttachments: boolean; isExpensive: boolean }> {
  const row = await prisma.askExecution.findFirst({
    where: { id: executionId, userId },
    select: { propertyId: true, sessionId: true, assemblyVersion: true, message: true },
  }).catch(() => null);
  if (!row) return { propertyId: null, hasAttachments: false, isExpensive: false };
  const hasAttachments = await hasLiveSessionAttachment(userId, row.sessionId);
  return {
    propertyId: row.propertyId ?? null,
    hasAttachments,
    isExpensive: hasAttachments || row.assemblyVersion != null || isMultiClauseRequest(row.message),
  };
}

export async function postAskExecution(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const parsed = CreateAskExecutionRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The Ask request is invalid.', details: parsed.error.flatten() } });
    // BICC-TRN-001: a browser that closes the connection before the answer is written has stopped the request. Cancellable work observes
    // the signal; committed work finishes and a reload shows its true state.
    // BICC-TRN-005/006: a per-identity and per-home concurrency limit. A refusal happens BEFORE anything is created, so the client's draft and client request id stay
    // reusable, and it names the exact wait (Retry-After and the body) instead of failing with a generic error.
    const hasAttachments = await hasLiveSessionAttachment(user.userId, parsed.data.sessionId ?? null);
    const workloadClasses = selectWorkloadClasses({
      hasAttachments,
      mayUseModel: mayUseRuntimeModel(hasAttachments),
      isExpensive: hasAttachments || isMultiClauseRequest(parsed.data.message),
    });
    const slot = askWorkloadGate.acquireMany(workloadClasses, user.userId, parsed.data.propertyId ?? null);
    if (!slot.granted) {
      askWorkloadRefusalsTotal.inc({ workload_class: slot.workloadClass, reason: slot.reason });
      res.setHeader('Retry-After', String(slot.retryAfterSeconds));
      return res.status(429).json({ success: false, error: { code: 'ASK_CAPACITY_EXCEEDED', message: workloadRefusalMessage(slot), retryAfterSeconds: slot.retryAfterSeconds, draftPreserved: true } });
    }
    const stop = requestStopSignal(res, { userId: user.userId });
    try {
      const execution = await createAskExecution(user.userId, parsed.data, user.role, { signal: stop.signal });
      return res.status(201).json({ success: true, data: execution });
    } finally {
      stop.release();
      slot.release();
    }
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND' || code === 'ASK_SESSION_NOT_FOUND') {
      return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask context was not found.' } });
    }
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  }
}

export async function postAskExecutionRetry(req: AuthRequest, res: Response, next: NextFunction) {
  let releaseSlot: (() => void) | null = null;
  let releaseStop: (() => void) | null = null;
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = RetryAskExecutionSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The retry request is invalid.', details: input.error.flatten() } });
    const ctx = await resolveExecutionWorkloadContext(user.userId, req.params.executionId);
    const slot = askWorkloadGate.acquireMany(
      selectWorkloadClasses({
        hasAttachments: ctx.hasAttachments,
        mayUseModel: mayUseRuntimeModel(ctx.hasAttachments),
        isExpensive: ctx.isExpensive,
      }),
      user.userId,
      ctx.propertyId,
    );
    if (!slot.granted) {
      askWorkloadRefusalsTotal.inc({ workload_class: slot.workloadClass, reason: slot.reason }); res.setHeader('Retry-After', String(slot.retryAfterSeconds));
      return res.status(429).json({ success: false, error: { code: 'ASK_CAPACITY_EXCEEDED', message: workloadRefusalMessage(slot), retryAfterSeconds: slot.retryAfterSeconds, draftPreserved: true } });
    }
    releaseSlot = slot.release;
    const stop = requestStopSignal(res, { userId: user.userId, executionId: req.params.executionId });
    releaseStop = stop.release;
    const retried = await retryAskExecution(user.userId, req.params.executionId, input.data, user.role, { signal: stop.signal });
    return res.status(201).json({ success: true, data: retried });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_EXECUTION_NOT_RETRYABLE') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'This response no longer needs a retry.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'That home is not available for your account.' } });
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  } finally { releaseStop?.(); releaseSlot?.(); }
}

export async function postAskExecutionRegenerate(req: AuthRequest, res: Response, next: NextFunction) {
  let releaseSlot: (() => void) | null = null;
  let releaseStop: (() => void) | null = null;
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = RegenerateAskExecutionSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The regenerate request is invalid.', details: input.error.flatten() } });
    const ctx = await resolveExecutionWorkloadContext(user.userId, req.params.executionId);
    const slot = askWorkloadGate.acquireMany(
      selectWorkloadClasses({
        hasAttachments: ctx.hasAttachments,
        mayUseModel: mayUseRuntimeModel(ctx.hasAttachments),
        isExpensive: ctx.isExpensive,
      }),
      user.userId,
      ctx.propertyId,
    );
    if (!slot.granted) {
      askWorkloadRefusalsTotal.inc({ workload_class: slot.workloadClass, reason: slot.reason }); res.setHeader('Retry-After', String(slot.retryAfterSeconds));
      return res.status(429).json({ success: false, error: { code: 'ASK_CAPACITY_EXCEEDED', message: workloadRefusalMessage(slot), retryAfterSeconds: slot.retryAfterSeconds, draftPreserved: true } });
    }
    releaseSlot = slot.release;
    const stop = requestStopSignal(res, { userId: user.userId, executionId: req.params.executionId });
    releaseStop = stop.release;
    const regenerated = await regenerateAskExecution(user.userId, req.params.executionId, input.data, user.role, { signal: stop.signal });
    return res.status(201).json({ success: true, data: regenerated });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_EXECUTION_NOT_REGENERABLE') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'This answer cannot be regenerated.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'That home is not available for your account.' } });
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  } finally { releaseStop?.(); releaseSlot?.(); }
}

export async function postAskConfirmation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = SubmitAskConfirmationSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CONFIRMATION', message: 'The confirmation is invalid.' } });
    return res.json({ success: true, data: await confirmAskExecution(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Your household role cannot perform this action.' } });
    if (code === 'ASK_CONTEXT_VERSION_CONFLICT') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'The workflow context changed.' } });
    if (code === 'ASK_CONFIRMATION_EXPIRED' || code === 'ASK_CONFIRMATION_NOT_ACTIVE' || code === 'ASK_CONFIRMATION_IDEMPOTENCY_CONFLICT' || code === 'ASK_CONFIRMATION_IN_PROGRESS') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Confirmation is unavailable.' } });
    return next(error);
  }
}

export async function postAskConfirmationEdit(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = EditAskConfirmationSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CONFIRMATION_EDIT', message: 'The edit is invalid.', details: input.error.flatten() } });
    return res.json({ success: true, data: await editAskConfirmation(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Your household role cannot perform this action.' } });
    if (code === 'ASK_CONTEXT_VERSION_CONFLICT') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'The workflow context changed.' } });
    if (code === 'ASK_INVALID_CONFIRMATION_EDIT') return res.status(400).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Enter a valid value.' } });
    if (code === 'ASK_CONFIRMATION_NOT_ACTIVE' || code === 'ASK_EDIT_NOT_SUPPORTED') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'This edit is unavailable.' } });
    return next(error);
  }
}

export async function postAskClarification(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = SubmitAskClarificationSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CLARIFICATION', message: 'The clarification is invalid.', details: input.error.flatten() } });
    return res.json({ success: true, data: await submitAskClarification(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Your household role cannot access this home.' } });
    if (code?.startsWith('ASK_CLARIFICATION_')) return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Clarification is unavailable.' } });
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  }
}

export async function postAskExecutionProperty(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = ResolveAskExecutionPropertySchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Select a home to continue.', details: input.error.flatten() } });
    return res.json({ success: true, data: await resolveAskExecutionProperty(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'That home is not available for your account.' } });
    if (code === 'ASK_PROPERTY_SELECTION_NOT_ACTIVE') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'This request no longer needs a home selection.' } });
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  }
}

export async function getAskConciergeHome(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(120).safeParse(req.query.propertyId);
    if (!propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId is required.' } });
    return res.json({ success: true, data: await getConciergeHome(user.userId, propertyId.data, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'That home is not available for your account.' } });
    return next(error);
  }
}

// Capability discovery Phase 7: a read of one domain-owned target selector. Writes nothing; a source failure is a 200 with state UNAVAILABLE, never an empty list.
export async function getAskTargetSelectionHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(120).safeParse(req.query.propertyId);
    if (!propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId is required.' } });
    return res.json({ success: true, data: await loadAskTargetSelection(req.params.selectorId, user.userId, propertyId.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_TARGET_SELECTOR_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'That selector does not exist.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'That home is not available to you.' } });
    return next(error);
  }
}

export async function postAskCancellation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    // BICC-TRN-001: abort any in-flight work bound to this execution before updating persisted state.
    abortActiveAskExecution(userId, req.params.executionId);
    // The add-item form steps aside for a label scan; that close is not the person giving up, so it is worded as the switch it is.
    const reason = req.body?.reason === 'SWITCHED_TO_LABEL_SCAN' ? 'SWITCHED_TO_LABEL_SCAN' as const : undefined;
    return res.json({ success: true, data: await cancelAskExecution(userId, req.params.executionId, { reason }) });
  } catch (error) {
    return next(error);
  }
}

// ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-001/RES-004: an explicit,
// homeowner-initiated "refresh this result" control. Reuses
// refreshAskExecutionAfterConflict as-is -- it already re-runs the
// execution's own operation/message and revalidates current authorization,
// previously reachable only from a capture-conflict error path.
export async function postAskExecutionRefresh(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    return res.json({ success: true, data: await refreshAskExecutionAfterConflict(userId, req.params.executionId) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Your household role cannot access this home.' } });
    if (code === 'ASK_SKILL_VERSION_UNAVAILABLE') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'This result can no longer be refreshed automatically.' } });
    return next(error);
  }
}

export async function patchAskMonitor(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const action = z.enum(['PAUSE', 'RESUME', 'STOP']).safeParse(req.body?.action);
    if (!action.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_MONITOR_ACTION', message: 'Invalid monitor action.' } });
    const status = action.data === 'PAUSE' ? RefinanceRateMonitorStatus.PAUSED : action.data === 'RESUME' ? RefinanceRateMonitorStatus.ACTIVE : RefinanceRateMonitorStatus.STOPPED;
    return res.json({ success: true, data: await updateRefinanceRateMonitorStatus(userId, req.params.monitorId, status) });
  } catch (error) {
    return next(error);
  }
}

export async function getAskMonitor(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    return res.json({ success: true, data: await getRefinanceRateMonitor(userId, req.params.monitorId) });
  } catch (error) {
    return next(error);
  }
}

export async function postAskCapture(req: AuthRequest, res: Response, next: NextFunction) {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
  try {
    const executionId = z.string().trim().min(1).max(160).safeParse(req.params.executionId);
    const input = SubmitAskCaptureRequestSchema.safeParse(req.body);
    if (!executionId.success || !input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CAPTURE', message: 'The inline answer is invalid.' } });
    const execution = await submitAskCapture(userId, executionId.data, input.data);
    return res.status(200).json({ success: true, data: execution });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Ask execution not found.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') {
      await recordAskCaptureFailure(req.params.executionId, 'PERMISSION_DENIED');
      return res.status(403).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Your household role cannot perform this action.' } });
    }
    if (code === 'ASK_CAPTURE_NOT_ACTIVE') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'Inline capture is no longer active.' } });
    if (code === 'ASK_CONTEXT_VERSION_CONFLICT') {
      await recordAskCaptureFailure(req.params.executionId, 'CONFLICT');
      const data = await refreshAskExecutionAfterConflict(userId, req.params.executionId);
      return res.status(409).json({ success: false, data, error: { code, message: error instanceof Error ? error.message : 'The home record changed.' } });
    }
    if (code === 'ASK_CAPTURE_IDEMPOTENCY_CONFLICT') return res.status(409).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'The inline answer was already submitted.' } });
    if (code === 'ASK_CAPTURE_CONFIRMATION_REQUIRED' || code === 'ASK_CAPTURE_VALIDATION_ERROR') return res.status(400).json({ success: false, error: { code, message: error instanceof Error ? error.message : 'The inline answer is invalid.' } });
    if (error instanceof PropertyContextVersionConflictError) {
      await recordAskCaptureFailure(req.params.executionId, 'CONFLICT');
      const data = await refreshAskExecutionAfterConflict(userId, req.params.executionId);
      return res.status(409).json({ success: false, data, error: { code: error.name, message: error.message } });
    }
    if (error instanceof PropertyContextIdempotencyConflictError) {
      return res.status(409).json({ success: false, error: { code: error.name, message: error.message } });
    }
    if (error instanceof PropertyContextCaptureValidationError) {
      return res.status(400).json({ success: false, error: { code: error.name, message: error.message } });
    }
    await recordAskCaptureFailure(req.params.executionId, 'RESUME_FAILED');
    const dependencyResponse = sendAskDependencyError(res, error);
    if (dependencyResponse) return dependencyResponse;
    return next(error);
  }
}

export async function postAskCaptureEvent(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = RecordAskCaptureEventSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CAPTURE_EVENT', message: 'The capture event is invalid.' } });
    await recordAskCaptureEvent(userId, req.params.executionId, input.data);
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
}

export async function getAskSessionExecutions(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const sessionId = z.string().trim().min(1).max(160).safeParse(req.params.sessionId);
    if (!sessionId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Ask session.' } });
    const [executions, lifecycleMode] = await Promise.all([getAskSession(userId, sessionId.data), getAskSessionLifecycleMode(userId, sessionId.data)]);
    return res.status(200).json({ success: true, data: { executions, lifecycleMode } });
  } catch (error) {
    return next(error);
  }
}

export async function getAskRecentSessions(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const allHomes = req.query.scope === 'all';
    const noHome = req.query.scope === 'none';
    if ((req.query.scope !== undefined && !allHomes && !noHome) || ((allHomes || noHome) && req.query.propertyId !== undefined)) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The conversation history scope is invalid.' } });
    const propertyId = allHomes || noHome ? null : z.string().trim().min(1).max(160).safeParse(req.query.propertyId);
    if (propertyId && !propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId is required for recent Ask sessions.' } });
    const cursor = z.string().min(1).max(512).optional().safeParse(req.query.cursor);
    if (!cursor.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The conversation history cursor is invalid.' } });
    // IW-HIST-011: the explicit archived view.
    const view = z.enum(['recent', 'archived']).optional().safeParse(req.query.view);
    if (!view.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The conversation history view is invalid.' } });
    return res.status(200).json({ success: true, data: await getRecentAskSessions(userId, propertyId?.data ?? null, cursor.data, undefined, view.data === 'archived' ? 'ARCHIVED' : 'RECENT', noHome) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    if (code === 'ASK_INVALID_CURSOR') return res.status(400).json({ success: false, error: { code, message: 'The conversation history cursor is invalid.' } });
    return next(error);
  }
}

export async function postAskSessionSearch(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = AskSessionSearchRequestSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The conversation search is invalid.' } });
    res.setHeader('Cache-Control', 'no-store');
    const propertyId = 'propertyId' in input.data ? input.data.propertyId : null;
    return res.status(200).json({ success: true, data: await getRecentAskSessions(userId, propertyId, input.data.cursor, input.data.query, 'RECENT', 'scope' in input.data && input.data.scope === 'NO_HOME') });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    if (code === 'ASK_INVALID_CURSOR') return res.status(400).json({ success: false, error: { code, message: 'The conversation history cursor is invalid.' } });
    return next(error);
  }
}

export async function getAskExecutionById(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    return res.status(200).json({ success: true, data: await getAskExecution(userId, req.params.executionId) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    return next(error);
  }
}

export async function getAskPendingExecutions(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(160).optional().safeParse(req.query.propertyId);
    if (!propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid pending-work property scope.' } });
    return res.status(200).json({ success: true, data: { items: await getAskPendingWork(userId, propertyId.data ?? null) } });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    return next(error);
  }
}

export async function postAskContinuation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = ContinueAskExecutionSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Ask continuation request.' } });
    return res.status(200).json({ success: true, data: await continueAskExecution(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(403).json({ success: false, error: { code: 'ASK_PERMISSION_REQUIRED', message: 'Access to this home is no longer available.' } });
    return next(error);
  }
}

export async function postAskCorrection(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = RequestAskCorrectionSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_CORRECTION', message: 'The correction request is invalid.' } });
    return res.status(200).json({ success: true, data: await requestAskCorrection(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    return next(error);
  }
}

export async function postAskFeedback(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = SubmitAskFeedbackSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_FEEDBACK', message: 'Choose helpful or not helpful.' } });
    return res.status(200).json({ success: true, data: await submitAskExecutionFeedback(userId, req.params.executionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    return next(error);
  }
}

// Explicit "Not now" / "Not relevant" on one offered Suggested Next Action. The reason is the only client input; the server resolves the rest.
export async function postDismissSuggestedAction(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = DismissSuggestedActionSchema.safeParse(req.body);
    if (!input.success || !SUGGESTED_NEXT_ACTION_ID_PATTERN.test(req.params.actionId)) {
      return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_DISMISSAL', message: 'Choose not now or not relevant for one offered action.' } });
    }
    await dismissSuggestedAction({ userId, executionId: req.params.executionId, actionId: req.params.actionId, reason: input.data.reason });
    return res.status(200).json({ success: true, data: { dismissed: true, reason: input.data.reason } });
  } catch (error) {
    if (error instanceof DismissSuggestedActionError) {
      const status = error.code === 'EXECUTION_NOT_FOUND' || error.code === 'ACTION_NOT_OFFERED' ? 404 : error.code === 'WRITE_FAILED' ? 503 : error.code === 'ACCESS_DENIED' ? 403 : 400;
      return res.status(status).json({ success: false, error: { code: `ASK_DISMISSAL_${error.code}`, message: 'This action cannot be dismissed that way.' } });
    }
    return next(error);
  }
}

export async function postHomeActionUsefulnessFeedback(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = SubmitHomeActionUsefulnessFeedbackSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_FEEDBACK', message: 'Choose useful or not useful.' } });
    return res.status(200).json({ success: true, data: await submitHomeActionUsefulnessFeedback(userId, req.params.executionId, req.params.homeActionId, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_EXECUTION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Ask execution not found.' } });
    return next(error);
  }
}

// IW-HIST-009..011, IW-HIST-014: rename, pin/unpin or archive/restore one conversation from the rail's session menu.
export async function patchAskSession(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const sessionId = z.string().trim().min(1).max(160).safeParse(req.params.sessionId);
    const input = AskSessionUpdateRequestSchema.safeParse(req.body);
    if (!sessionId.success || !input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The conversation change is invalid.' } });
    return res.status(200).json({ success: true, data: await updateAskSessionForUser(userId, sessionId.data, input.data) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_SESSION_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Conversation not found or access was removed.' } });
    return next(error);
  }
}

export async function deleteAskSession(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const sessionId = z.string().trim().min(1).max(160).safeParse(req.params.sessionId);
    if (!sessionId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Ask session.' } });
    await deleteAskSessionForUser(userId, sessionId.data);
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
}

export async function postAskSessionBulkAction(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const input = AskSessionBulkActionRequestSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'The bulk conversation change is invalid.' } });
    const result = input.data.action === 'DELETE'
      ? await deleteAskSessionsForUser(userId, input.data.sessionIds)
      : await archiveAskSessionsForUser(userId, input.data.sessionIds);
    return res.status(200).json({ success: true, data: { requestedCount: input.data.sessionIds.length, ...result } });
  } catch (error) {
    return next(error);
  }
}

// Record destination index (Sole Homeowner Interface Phase 2): every registered record section with its honest state and count.
export async function getAskRecordIndexHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(160).safeParse(req.query.propertyId);
    if (!propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId is required.' } });
    return res.status(200).json({ success: true, data: await getAskRecordIndex(user.userId, propertyId.data, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    return next(error);
  }
}

const AskRecordCollectionQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
  cursor: z.string().trim().min(1).max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  search: z.string().max(200).optional(),
  floor: z.string().trim().max(8).optional(),
  category: z.string().trim().max(40).optional(),
  room: z.string().trim().max(64).optional(),
  status: z.string().trim().max(24).optional(),
  kind: z.string().trim().max(40).optional(),
  type: z.string().trim().max(40).optional(),
  verification: z.string().trim().max(40).optional(),
  year: z.string().trim().max(8).optional(),
  state: z.string().trim().max(8).optional(),
  coverageType: z.string().trim().max(60).optional(),
  phase: z.string().trim().max(24).optional(),
  role: z.string().trim().max(16).optional(),
});

// One page of a Record section's complete collection, with the total, continuation cursor, sort and applied filters.
export async function getAskRecordSectionPage(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskRecordCollectionQuerySchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid record collection request.' } });
    const { propertyId, cursor, limit, search, floor, category, room, status, kind, type, verification, year, state, coverageType, phase, role } = query.data;
    return res.status(200).json({ success: true, data: await getAskRecordCollectionPage(user.userId, propertyId, req.params.sectionId, { cursor, limit, search, filters: { floor, category, room, status, kind, type, verification, year, state, coverageType, phase, role } }, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code, message: 'Invalid record collection request.' } });
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: 'Your household role cannot read this section.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    if (error instanceof AskRecordSectionUnavailableError) {
      const status = error.reason === 'NOT_APPLICABLE' || error.reason === 'CONTEXT_REQUIRED' ? 409 : 404;
      return res.status(status).json({ success: false, error: { code: error.code, reason: error.reason, message: 'This record section is not available.' } });
    }
    return next(error);
  }
}

// The canonical Work index (FR-WORK-001/005): one authorized, keyset-paged lifecycle view. Side-effect free; reauthorizes on every call.
const AskWorkQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
  view: z.string().trim().max(24).optional(),
  cursor: z.string().trim().min(1).max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  workType: z.string().trim().max(40).optional(),
  status: z.string().trim().max(60).optional(),
});

export async function getAskWorkPageHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskWorkQuerySchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Work request.' } });
    const { propertyId, ...rest } = query.data;
    return res.status(200).json({ success: true, data: await getAskWorkPage(user.userId, propertyId, rest, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (error instanceof AskWorkInvalidRequestError || code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Work request.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    return next(error);
  }
}

// Opens one piece of work: rereads current state and reports a single recovery outcome (FR-WORK-004). Side-effect free.
const AskWorkResolveQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
  workKey: z.string().trim().min(1).max(320),
  version: z.string().trim().max(200).optional(),
});

export async function getAskWorkResolveHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskWorkResolveQuerySchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Work request.' } });
    return res.status(200).json({ success: true, data: await resolveAskWorkForUser(user.userId, query.data.propertyId, query.data.workKey, query.data.version, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (error instanceof AskWorkInvalidRequestError || code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Work request.' } });
    return next(error);
  }
}

// Notifications (FR-NOTIF-001..004): the unified inbox, opening an item against live records, dismiss and read, and the central settings.
const AskNotificationListSchema = z.object({
  view: z.enum(['INBOX', 'DISMISSED']).optional(),
  cursor: z.string().trim().min(1).max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  unreadOnly: z.enum(['true', 'false']).optional(),
  category: z.string().trim().max(40).optional(),
  propertyId: z.string().trim().min(1).max(160).optional(),
});

function notificationError(error: unknown, res: Response, next: NextFunction) {
  const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
  if (error instanceof AskNotificationInvalidRequestError || code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification request.' } });
  if (error instanceof AskNotificationNotFoundError) return res.status(404).json({ success: false, error: { code: 'ASK_NOTIFICATION_NOT_FOUND', message: 'Notification not found.' } });
  if (error instanceof AskNotificationSettingsError) return res.status(error.code === 'ASK_INVALID_REQUEST' ? 400 : 409).json({ success: false, error: { code: error.code, message: error.message } });
  return next(error);
}

export async function getAskNotificationsHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskNotificationListSchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification request.' } });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: await listAskNotifications(user.userId, { ...query.data, unreadOnly: query.data.unreadOnly === 'true' }, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function postAskNotificationOpenHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: await openAskNotification(user.userId, req.params.id, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function patchAskNotificationDismissHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = z.object({ dismissed: z.boolean() }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification request.' } });
    return res.status(200).json({ success: true, data: await setAskNotificationDismissed(user.userId, req.params.id, body.data.dismissed, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function patchAskNotificationReadHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = z.object({ read: z.boolean() }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification request.' } });
    return res.status(200).json({ success: true, data: await setAskNotificationRead(user.userId, req.params.id, body.data.read, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function getAskNotificationSettingsHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: await getAskNotificationSettings(user.userId, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function putAskNotificationCategoryHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = z.object({ mode: z.enum(['ON', 'MUTED', 'SNOOZED']), snoozedUntil: z.string().datetime().nullable().optional(), cadence: z.enum(['IMMEDIATE', 'DAILY_DIGEST', 'WEEKLY_BRIEF']).nullable().optional() }).strict().safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification setting.' } });
    return res.status(200).json({ success: true, data: await updateAskNotificationCategory(user.userId, req.params.category, body.data, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function putAskNotificationQuietHoursHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = z.object({ start: z.string().nullable(), end: z.string().nullable(), timezone: z.string().trim().min(1).max(100) }).strict().safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification setting.' } });
    return res.status(200).json({ success: true, data: await updateAskNotificationQuietHours(user.userId, body.data, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

export async function putAskNotificationConsentHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = z.object({ granted: z.boolean() }).strict().safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid notification setting.' } });
    return res.status(200).json({ success: true, data: await setAskNotificationConsent(user.userId, req.params.category, body.data.granted, user.role) });
  } catch (error) { return notificationError(error, res, next); }
}

// Federated search (FR-SEARCH-001..004). A POST so the query text travels in the body, not in a URL that access logs would keep. Never cached.
const AskSearchBodySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
  query: z.string().max(400),
  group: z.enum(['RECORD', 'WORK', 'SAVED', 'HISTORY', 'CAPABILITY']).optional(),
});

export async function postAskSearchHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = AskSearchBodySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid search request.' } });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: await searchAsk(user.userId, body.data.propertyId, body.data.query, user.role, body.data.group ?? null) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (error instanceof AskSearchInvalidRequestError || code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid search request.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    return next(error);
  }
}

// Saved (FR-SAVED-001..003): the artifact projection, reopen, and this person's own archive choice. Reads are side-effect free.
const AskSavedQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
  cursor: z.string().trim().min(1).max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  search: z.string().max(200).optional(),
  artifactType: z.string().trim().max(60).optional(),
  freshness: z.string().trim().max(20).optional(),
  archived: z.enum(['true', 'false']).optional(),
});
const AskSavedResolveSchema = z.object({ propertyId: z.string().trim().min(1).max(160), artifactKey: z.string().trim().min(1).max(320) });
const AskSavedArchiveSchema = z.object({ propertyId: z.string().trim().min(1).max(160), artifactKey: z.string().trim().min(1).max(320), archived: z.boolean() });

function savedError(error: unknown, res: Response, next: NextFunction) {
  const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
  if (error instanceof AskSavedInvalidRequestError || code === 'ASK_INVALID_REQUEST') return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Saved request.' } });
  if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
  return next(error);
}

export async function getAskSavedPageHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskSavedQuerySchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Saved request.' } });
    const { propertyId, archived, ...rest } = query.data;
    return res.status(200).json({ success: true, data: await getAskSavedPage(user.userId, propertyId, { ...rest, archived: archived === 'true' }, user.role) });
  } catch (error) { return savedError(error, res, next); }
}

export async function getAskSavedResolveHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const query = AskSavedResolveSchema.safeParse(req.query);
    if (!query.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Saved request.' } });
    return res.status(200).json({ success: true, data: await resolveAskSavedArtifactForUser(user.userId, query.data.propertyId, query.data.artifactKey, user.role) });
  } catch (error) { return savedError(error, res, next); }
}

export async function patchAskSavedArchiveHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const body = AskSavedArchiveSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'Invalid Saved request.' } });
    return res.status(200).json({ success: true, data: await setAskSavedArchive(user.userId, body.data.propertyId, body.data.artifactKey, body.data.archived, user.role) });
  } catch (error) { return savedError(error, res, next); }
}

// One record's canonical detail, provenance and correction routes (FR-REC-004/005). Reauthorizes when the detail opens.
export async function getAskRecordDetailHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(160).safeParse(req.query.propertyId);
    const recordId = z.string().trim().min(1).max(160).safeParse(req.params.recordId);
    if (!propertyId.success || !recordId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId and record id are required.' } });
    return res.status(200).json({ success: true, data: await getAskRecordDetail(user.userId, propertyId.data, req.params.sectionId, recordId.data, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PERMISSION_REQUIRED') return res.status(403).json({ success: false, error: { code, message: 'Your household role cannot read this section.' } });
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    if (code === 'ASK_RECORD_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Record not found.' } });
    if (error instanceof AskRecordSectionUnavailableError) {
      const status = error.reason === 'NOT_APPLICABLE' || error.reason === 'CONTEXT_REQUIRED' ? 409 : 404;
      return res.status(status).json({ success: false, error: { code: error.code, reason: error.reason, message: 'This record detail is not available.' } });
    }
    return next(error);
  }
}

// Export review (FR-REC-006): what the home-report pack includes and excludes, how sensitive fields are handled, and the limits that apply.
// Read-only; creating the export stays the existing explicit action.
export async function getAskRecordExportReviewHandler(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: { code: 'AUTH_REQUIRED', message: 'Authentication required.' } });
    const propertyId = z.string().trim().min(1).max(160).safeParse(req.query.propertyId);
    if (!propertyId.success) return res.status(400).json({ success: false, error: { code: 'ASK_INVALID_REQUEST', message: 'A propertyId is required.' } });
    return res.status(200).json({ success: true, data: await getAskRecordExportReview(user.userId, propertyId.data, user.role) });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    if (code === 'ASK_PROPERTY_NOT_FOUND') return res.status(404).json({ success: false, error: { code, message: 'Property not found or access was removed.' } });
    return next(error);
  }
}
