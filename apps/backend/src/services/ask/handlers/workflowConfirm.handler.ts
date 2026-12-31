// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { findingLabel, isFindingOwner } from '../support/inspectionOwnerOnly';
import { resolvePropertyAccess } from '../../propertyAccess.service';
import { AskExecution, MaintenanceTaskPriority, MaintenanceTaskStatus, NotificationCadence, Prisma, RefinanceRateMonitorProduct } from '@prisma/client';
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { ASK_RESPONSE_SCHEMA_VERSION, type AskExecutionResponse, type EditAskConfirmation } from '../../../productFramework/ask/ask.contract';
import { PropertyMaintenanceTaskService } from '../../PropertyMaintenanceTask.service';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerConfirmCapabilityHandler, type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { assertCoverageConflictFree } from '../../coverageConflict.service';
import { createOrUpdateRefinanceRateMonitor } from '../../../refinanceRadar/refinanceRateMonitor.service';
import { PropertySaleCaseService } from '../../propertySaleCase.service';
import { guidanceJourneyService } from '../../guidanceEngine/guidanceJourney.service';
import { GUIDANCE_STEP_REFUSAL_TEXT, resolveGuidanceRecallStep } from '../support/guidanceStepBinding';
import { reportRecallMatchStep, type RecallMatchReportAction, type RecallMatchReportRow } from '../../guidanceEngine/guidanceToolReporting';
import { getOrCreateQuoteComparisonWorkspace } from '../../quoteComparison.service';
import { upsertNotificationPreference } from '../../notificationPreference.service';
import { asInputJson, GuidanceJourneyCommandInputSchema, guidanceJourneyContextVersion, HomeDeadlineMonitorInputSchema, homeDeadlineSourceVersion, InspectionResolution, InspectionResolutionSchema, mapPersistedExecution, preservedExecutionHistory, propertySummary, QuoteWorkspaceCommandInputSchema, RecallResolution, RecallResolutionSchema } from '../askHandlerSupport';
import { INSPECTION_RESOLUTION_DEFAULT, inspectionFindingVersion, inspectionResolutionEditableFields } from '../handlers/inspection.handler';
import { RECALL_RESOLUTION_DEFAULT, recallMatchVersion, recallResolutionEditableFields } from '../handlers/recallReview.handler';
import { confirmRecallMatch, dismissRecallMatch, resolveRecallMatch } from '../../recalls.service';
import { quoteWorkspaceContextVersion } from '../handlers/quotes.handler';
import { refinanceMonitorBlock, refinanceMonitorContextVersion } from '../handlers/refinance.handler';
import { SALE_READINESS_ITEM_STATUS_LABELS, sellerPrepItemContextVersion } from '../handlers/sellHoldRent.handler';
import { CLAIM_TYPE_PATTERNS, claimConflictDescription } from '../handlers/claims.handler';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { maintenanceTaskVersion } from '../handlers/maintenance.handler';
import { ClaimsService } from '../../claims/claims.service';
import type { ClaimStatus, ClaimType } from '../../../types/claims.types';
import { acceptFindingAsWork, dismissFinding, resolveFinding } from '../../inspectionHub.service';
import { receiptFollowUpAction } from '../support/receiptFollowUps';

export function saleReadinessItemConflictDescription(item: { title: string; status: string }): string {
  const statusLabel = SALE_READINESS_ITEM_STATUS_LABELS[item.status] ?? item.status.toLowerCase().replace(/_/g, ' ');
  return `"${item.title}" changed in another session before this could be confirmed -- it is now ${statusLabel}. Review its current state and try again.`;
}

export async function editInspectionFindingResolveConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
  userId: string,
): Promise<AskExecutionResponse> {
  const isOwner = isFindingOwner((await resolvePropertyAccess(userId, execution.propertyId!))?.role);
  const existing = InspectionResolutionSchema.safeParse(parameters.inspectionResolution);
  if (parameters.inspectionFindingAction !== 'RESOLVE' || !existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const unknownField = Object.keys(input.edits).find((key) => !['method', 'notes', 'costCents'].includes(key));
  if (unknownField) throw Object.assign(new Error('Only the resolution method, notes and cost can be edited.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const next: InspectionResolution = { ...existing.data };
  if (input.edits.method !== undefined) {
    const method = InspectionResolutionSchema.shape.method.safeParse(input.edits.method.trim());
    if (!method.success) throw Object.assign(new Error('Choose one of the listed resolution methods.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    next.method = method.data;
  }
  if (input.edits.notes !== undefined) {
    if (input.edits.notes.trim().length > 1000) throw Object.assign(new Error('Keep the notes to 1000 characters or fewer.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    next.notes = input.edits.notes.trim() || null;
  }
  if (input.edits.costCents !== undefined) {
    const text = input.edits.costCents.trim();
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) throw Object.assign(new Error('Enter an amount in dollars, such as 850 or 850.50.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    next.costCents = Math.round(Number(text) * 100);
  }
  const resolution = InspectionResolutionSchema.parse(next);
  const findingId = typeof parameters.inspectionFindingId === 'string' ? parameters.inspectionFindingId : '';
  const finding = await prisma.inspectionFinding.findFirst({ where: { id: findingId, propertyId: execution.propertyId! }, select: { id: true, homeSystem: true, subsystem: true, severity: true, ...(isOwner ? { inspectorDescription: true } : {}) } }) as { id: string; homeSystem: string; subsystem?: string | null; severity: string; inspectorDescription?: string } | null;
  if (!finding) throw Object.assign(new Error('This inspection finding is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const newConfirmation = {
    confirmationId: `inspection-finding-${finding.id}-${nextVersion}`, version: nextVersion, title: 'Resolve this finding?', description: isOwner && finding.inspectorDescription ? finding.inspectorDescription : findingLabel(finding, false),
    fields: [{ label: 'System', value: finding.homeSystem }, { label: 'Severity', value: String(finding.severity).toLowerCase() }, { label: 'Action', value: 'resolve' }],
    editableFields: inspectionResolutionEditableFields(resolution), confirmLabel: 'Resolve finding',
    consentText: 'I reviewed this inspection finding and authorize updating its disposition.', expiresAt: expiresAt.toISOString(),
  };
  const reviewBlock = { type: 'SUMMARY' as const, id: 'inspection-finding-review', title: 'Review resolve action', body: 'Resolving records how this finding was handled on the inspection record.', tone: 'CAUTION' as const, actions: [] };
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, inspectionResolution: resolution, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
      resultJson: asInputJson({
        schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: [reviewBlock], captureRequests: [], confirmation: newConfirmation, clarification: null, suggestions: [],
        ...preservedExecutionHistory(execution.resultJson, [reviewBlock]),
      }),
    },
  });
  if (editWrite.count !== 1) throw Object.assign(new Error('This confirmation changed before your edit was applied. Review the current proposal and try again.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  await prisma.askExecutionEvent.create({
    data: { executionId: execution.id, eventType: 'CONFIRMATION_EDITED', metadataJson: asInputJson({ previousVersion: input.confirmationVersion, newVersion: nextVersion, editedFields: Object.keys(input.edits) }) },
  });
  const saved = await prisma.askExecution.findUniqueOrThrow({ where: { id: execution.id } });
  return mapPersistedExecution(saved, await propertySummary(execution.propertyId));
}

// Group B recall-mutation follow-up (gap audit §17; FRD v1.163). Same edit-in-place pattern as
// editInspectionFindingResolveConfirmation above, minus the cost field (recalls.service.ts's
// resolveRecallMatch has none).
export async function editRecallMatchResolveConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
  userId: string,
): Promise<AskExecutionResponse> {
  void userId;
  const existing = RecallResolutionSchema.safeParse(parameters.recallResolution);
  if (parameters.recallMatchAction !== 'RESOLVE' || !existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const unknownField = Object.keys(input.edits).find((key) => !['resolutionType', 'resolutionNotes'].includes(key));
  if (unknownField) throw Object.assign(new Error('Only the resolution type and notes can be edited.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const next: RecallResolution = { ...existing.data };
  if (input.edits.resolutionType !== undefined) {
    const resolutionType = RecallResolutionSchema.shape.resolutionType.safeParse(input.edits.resolutionType.trim());
    if (!resolutionType.success) throw Object.assign(new Error('Choose one of the listed resolution types.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    next.resolutionType = resolutionType.data;
  }
  if (input.edits.resolutionNotes !== undefined) {
    if (input.edits.resolutionNotes.trim().length > 1000) throw Object.assign(new Error('Keep the notes to 1000 characters or fewer.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    next.resolutionNotes = input.edits.resolutionNotes.trim() || null;
  }
  const resolution = RecallResolutionSchema.parse(next);
  const matchId = typeof parameters.recallMatchId === 'string' ? parameters.recallMatchId : '';
  const match = await prisma.recallMatch.findFirst({ where: { id: matchId, propertyId: execution.propertyId! }, include: { recall: true } });
  if (!match) throw Object.assign(new Error('This recall match is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const newConfirmation = {
    confirmationId: `recall-match-${match.id}-${nextVersion}`, version: nextVersion, title: 'Resolve this recall match?', description: match.recall.title,
    fields: [{ label: 'Recall', value: match.recall.title }, { label: 'Severity', value: String(match.recall.severity).toLowerCase() }, { label: 'Action', value: 'resolve' }],
    editableFields: recallResolutionEditableFields(resolution), confirmLabel: 'Resolve match',
    consentText: 'I reviewed this recall match and authorize updating its disposition.', expiresAt: expiresAt.toISOString(),
  };
  const reviewBlock = { type: 'SUMMARY' as const, id: 'recall-match-review', title: 'Review resolve action', body: 'Resolving records how this recall was handled on the recall match.', tone: 'CAUTION' as const, actions: [] };
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, recallResolution: resolution, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
      resultJson: asInputJson({
        schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: [reviewBlock], captureRequests: [], confirmation: newConfirmation, clarification: null, suggestions: [],
        ...preservedExecutionHistory(execution.resultJson, [reviewBlock]),
      }),
    },
  });
  if (editWrite.count !== 1) throw Object.assign(new Error('This confirmation changed before your edit was applied. Review the current proposal and try again.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  await prisma.askExecutionEvent.create({
    data: { executionId: execution.id, eventType: 'CONFIRMATION_EDITED', metadataJson: asInputJson({ previousVersion: input.confirmationVersion, newVersion: nextVersion, editedFields: Object.keys(input.edits) }) },
  });
  const saved = await prisma.askExecution.findUniqueOrThrow({ where: { id: execution.id } });
  return mapPersistedExecution(saved, await propertySummary(execution.propertyId));
}

// Ask Cozy Stage 3, Phase 2 (implementation plan section 8, item "New this
// revision (Section 4.9)"; FRD section 17). Replaces confirmAskExecution's former
// ~960-line domain-branching write-dispatch if/else chain with a
// confirm-time capability registry, mirroring Phase 1's propose-time
// migration exactly -- one thin registration per confirmation-required
// operation, handler bodies unchanged (moved verbatim, not rewritten),
// keyed by each command's own declared adapterKey
// (ASK_DOMAIN_COMMAND_REGISTRY, the authoritative source for all 25
// confirmation-required operations). confirmAskExecution's own claim/
// lease/authorization/completion lifecycle (FRD section 22) is untouched --
// only the per-operation write dispatch inside its try block moved.
async function confirmClaimFile(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const title = parameters.claimTitle;
    const type = parameters.claimType;
    const description = parameters.claimDescription;
    const sourceType = parameters.claimSourceType;
    if (typeof title !== 'string' || !title.trim() || typeof type !== 'string' || !CLAIM_TYPE_PATTERNS.some(([, candidate]) => candidate === type) && type !== 'OTHER') {
      const error = new Error('The draft claim details are no longer valid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const claim = await ClaimsService.createClaim(execution.propertyId, userId, {
      title: title.trim(), type: type as ClaimType,
      description: typeof description === 'string' ? description : null,
      incidentAt: typeof parameters.claimIncidentOn === 'string' ? parameters.claimIncidentOn : null,
      roomId: typeof parameters.claimRoomId === 'string' ? parameters.claimRoomId : null,
      recordIds: Array.isArray(parameters.claimRecordIds) ? parameters.claimRecordIds.filter((id): id is string => typeof id === 'string') : [],
      sourceType: typeof sourceType === 'string' ? sourceType as 'INSURANCE' | 'HOME_WARRANTY' | 'MANUFACTURER_WARRANTY' | 'OUT_OF_POCKET' | 'UNKNOWN' : 'UNKNOWN',
      generateChecklist: true,
    });
    artifactType = 'CLAIM'; artifactId = claim.id;
    result = { status: 'COMPLETED', reasonCode: 'CLAIM_DRAFT_CREATED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `claim-created-${claim.id}`, title: 'Draft claim created', status: 'COMPLETED', description: 'The draft claim, its checklist, a timeline entry and a work item to track it were created. Nothing was submitted to an insurer or warranty provider.', details: [{ label: 'Claim', value: claim.title }, { label: 'Status', value: String(claim.status).toLowerCase() }], actions: [receiptFollowUpAction('CLAIMS')] }], suggestions: [] };
    // P05 fix: previously never called any reconciliation mechanism -- a
    // durable receipt existed, but the incidents/claims list the homeowner
    // may have been viewing (INCIDENT_CONTINUATION) had no read-retry path
    // back to its current state beyond re-asking from scratch.
    const claimFileRefresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (claimFileRefresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `claim-list-refresh-failed-${claim.id}`, title: 'Saved; list could not refresh',
        body: 'This draft claim was created. The list you were viewing could not refresh automatically -- ask "Show my recorded claims" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: claimFileRefresh.refreshedExecutions };
}

async function confirmClaimTransition(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const claimId = parameters.claimId;
    const nextStatus = parameters.claimToStatus;
    if (typeof claimId !== 'string' || typeof nextStatus !== 'string') throw Object.assign(new Error('The claim transition is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const claim = await prisma.claim.findFirst({ where: { id: claimId, propertyId: execution.propertyId }, select: { id: true, title: true, status: true, updatedAt: true } });
    if (!claim) throw Object.assign(new Error('The selected claim is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const currentVersion = createHash('sha256').update(`${claim.id}:${claim.status}:${claim.updatedAt.toISOString()}`).digest('hex');
    if (parameters.claimContextVersion !== currentVersion && claim.status !== nextStatus) throw Object.assign(new Error(claimConflictDescription(claim)), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    let updated: { status: string; title: string };
    try {
      updated = claim.status === nextStatus ? await ClaimsService.getClaim(execution.propertyId, claim.id) : await ClaimsService.updateClaim(execution.propertyId, claim.id, userId, { status: nextStatus as ClaimStatus });
    } catch (error) {
      // The same checklist gate the traditional Claims page reports (ClaimQuickActions): name what blocks submitting.
      const blocked = error as { code?: string; details?: { blocking?: Array<{ title: string; missingDocs?: number }> } };
      if (blocked?.code !== 'CLAIM_SUBMIT_BLOCKED') throw error;
      const blocking = blocked.details?.blocking ?? [];
      // Owner audience policy 2026-11-13: checklist titles are free-form and OWNER-only; a contributor is told how many items block, not what they are called.
      const items = access.role === 'OWNER'
        ? blocking.slice(0, 3).map((item) => item.missingDocs ? `${item.title} (missing ${item.missingDocs} document${item.missingDocs === 1 ? '' : 's'})` : `${item.title} (not done)`)
        : [];
      const countOnly = access.role !== 'OWNER' && blocking.length ? ` (${blocking.length} checklist item${blocking.length === 1 ? ' needs' : 's need'} attention)` : '';
      throw Object.assign(new Error(`This claim cannot be submitted yet. Finish its checklist first${items.length ? `: ${items.join('; ')}` : ''}${countOnly}. Nothing was changed.`), { code: 'CLAIM_SUBMIT_BLOCKED' });
    }
    artifactType = 'CLAIM'; artifactId = claim.id;
    result = { status: 'COMPLETED', reasonCode: 'CLAIM_STATUS_UPDATED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `claim-updated-${claim.id}`, title: 'Claim status updated', status: 'COMPLETED', description: 'The claim and the work item that tracks it were updated.', details: [{ label: 'Claim', value: updated.title }, { label: 'Status', value: String(updated.status).toLowerCase().replace(/_/g, ' ') }], actions: [receiptFollowUpAction('CLAIMS')] }], suggestions: [] };
    // P05 fix: see confirmClaimFile's identical fix above -- same missing
    // reconciliation mechanism, same INCIDENT_CONTINUATION sibling.
    const claimTransitionRefresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (claimTransitionRefresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `claim-list-refresh-failed-${claim.id}`, title: 'Saved; list could not refresh',
        body: 'This claim status change was saved. The list you were viewing could not refresh automatically -- ask "Show my open claims" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: claimTransitionRefresh.refreshedExecutions };
}

// IW-PRES-015 (FRD v1.75): applies a deck batch. Each finding is re-read and re-checked exactly as the single confirm
// does (a change made while the confirmation was open leaves that finding untouched; an already-applied change counts
// as done). The writes are not one transaction, so the receipt says what happened to each finding.
async function confirmInspectionFindingBatch(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const isOwner = isFindingOwner(ctx.access.role);
  const entries = (Array.isArray(parameters.inspectionFindingBatch) ? parameters.inspectionFindingBatch : []) as Array<Record<string, unknown>>;
  const valid = entries.filter((entry) => typeof entry.findingId === 'string' && typeof entry.reportId === 'string' && (entry.action === 'ACCEPT' || entry.action === 'DISMISS'));
  if (!valid.length || valid.length !== entries.length) throw Object.assign(new Error('The inspection finding decisions are invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const outcomes: Array<{ id: string; title: string; outcome: 'APPLIED' | 'ALREADY' | 'CHANGED' | 'GONE' | 'FAILED'; action: 'ACCEPT' | 'DISMISS' }> = [];
  for (const entry of valid) {
    const findingId = entry.findingId as string;
    const reportId = entry.reportId as string;
    const action = entry.action as 'ACCEPT' | 'DISMISS';
    const finding = await prisma.inspectionFinding.findFirst({ where: { id: findingId, reportId, propertyId: execution.propertyId }, select: { id: true, homeSystem: true, subsystem: true, severity: true, status: true, workDisposition: true, updatedAt: true, ...(isOwner ? { inspectorDescription: true } : {}) } }) as { id: string; homeSystem: string; subsystem?: string | null; severity?: string; inspectorDescription?: string; status: string; workDisposition: string; updatedAt: Date } | null;
    if (!finding) { outcomes.push({ id: findingId, title: 'A finding', outcome: 'GONE', action }); continue; }
    const title = findingLabel(finding, isOwner);
    const alreadyApplied = (action === 'ACCEPT' && finding.workDisposition === 'ACCEPTED') || (action === 'DISMISS' && finding.status === 'DISMISSED');
    if (alreadyApplied) { outcomes.push({ id: finding.id, title, outcome: 'ALREADY', action }); continue; }
    if (entry.contextVersion !== inspectionFindingVersion(finding)) { outcomes.push({ id: finding.id, title, outcome: 'CHANGED', action }); continue; }
    try {
      if (action === 'ACCEPT') await acceptFindingAsWork(finding.id, reportId, execution.propertyId, userId);
      else await dismissFinding(finding.id, reportId, execution.propertyId, 'Dismissed through Ask after homeowner confirmation.', userId);
      outcomes.push({ id: finding.id, title, outcome: 'APPLIED', action });
    } catch (error) {
      logger.warn({ error, findingId: finding.id }, '[ask-inspection-batch] finding update failed');
      outcomes.push({ id: finding.id, title, outcome: 'FAILED', action });
    }
  }
  const done = outcomes.filter((entry) => entry.outcome === 'APPLIED' || entry.outcome === 'ALREADY');
  if (!done.length) throw Object.assign(new Error(outcomes.some((entry) => entry.outcome === 'FAILED') ? 'None of these findings could be updated. Nothing was changed.' : 'These findings changed while the confirmation was open. Nothing was changed. Review them and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const doneLabel = (entry: typeof outcomes[number]) => entry.outcome === 'ALREADY' ? 'Already done' : entry.action === 'ACCEPT' ? 'Accepted as work' : 'Dismissed';
  const notDone = outcomes.filter((entry) => entry.outcome !== 'APPLIED' && entry.outcome !== 'ALREADY');
  const notDoneReason = { CHANGED: 'changed while the confirmation was open', GONE: 'no longer exists', FAILED: 'could not be saved', APPLIED: '', ALREADY: '' } as const;
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'INSPECTION_FINDING_BATCH_UPDATED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: 'inspection-finding-batch-updated', title: `${done.length} inspection finding${done.length === 1 ? '' : 's'} updated`, status: 'COMPLETED',
      description: 'Accepted findings become work to do. Dismissed findings are closed with nothing to do.',
      details: [...done.map((entry) => ({ label: entry.title.slice(0, 120), value: doneLabel(entry) })), ...notDone.map((entry) => ({ label: entry.title.slice(0, 120), value: 'Not changed' }))].slice(0, 12),
      actions: [],
    }, ...(notDone.length ? [{
      type: 'LIMITATION' as const, id: 'inspection-finding-batch-not-changed', title: `${notDone.length} finding${notDone.length === 1 ? ' was' : 's were'} not changed`, severity: 'CAUTION' as const,
      body: notDone.map((entry) => `${entry.title} ${notDoneReason[entry.outcome]}.`).slice(0, 10).join(' '),
    }] : [])],
    suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({ type: 'LIMITATION', id: 'inspection-finding-batch-refresh-failed', title: 'Saved; list could not refresh', severity: 'CAUTION', body: 'These updates were saved. The findings list you were viewing could not refresh automatically -- ask "Show remaining inspection findings" to see its current state.' });
  }
  return { result, artifactType: 'INSPECTION_FINDING', artifactId: done[0].id, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmInspectionFindingUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  if (Array.isArray(ctx.parameters.inspectionFindingBatch)) return confirmInspectionFindingBatch(ctx);
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const findingId = parameters.inspectionFindingId;
    const reportId = parameters.inspectionReportId;
    const action = parameters.inspectionFindingAction;
    if (typeof findingId !== 'string' || typeof reportId !== 'string' || !['ACCEPT', 'DISMISS', 'RESOLVE'].includes(String(action))) throw Object.assign(new Error('The inspection finding action is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const finding = await prisma.inspectionFinding.findFirst({ where: { id: findingId, reportId, propertyId: execution.propertyId }, select: { id: true, homeSystem: true, status: true, workDisposition: true, updatedAt: true } });
    if (!finding) throw Object.assign(new Error('The selected inspection finding is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const currentVersion = createHash('sha256').update(`${finding.id}:${finding.status}:${finding.workDisposition}:${finding.updatedAt.toISOString()}`).digest('hex');
    const alreadyApplied = (action === 'ACCEPT' && finding.workDisposition === 'ACCEPTED') || (action === 'DISMISS' && finding.status === 'DISMISSED') || (action === 'RESOLVE' && finding.status === 'RESOLVED');
    if (parameters.inspectionFindingContextVersion !== currentVersion && !alreadyApplied) throw Object.assign(new Error('This inspection finding changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    if (!alreadyApplied) {
      if (action === 'ACCEPT') await acceptFindingAsWork(finding.id, reportId, execution.propertyId, userId);
      else if (action === 'DISMISS') await dismissFinding(finding.id, reportId, execution.propertyId, 'Dismissed through Ask after homeowner confirmation.', userId);
      else {
        // Older proposals (before FRD v1.43) carry no resolution; they get the traditional dialog's default method.
        const resolution = InspectionResolutionSchema.safeParse(parameters.inspectionResolution ?? INSPECTION_RESOLUTION_DEFAULT);
        if (!resolution.success) throw Object.assign(new Error('The resolution details are invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
        await resolveFinding(finding.id, execution.propertyId, {
          resolutionMethod: resolution.data.method,
          ...(resolution.data.notes ? { resolutionNotes: resolution.data.notes } : {}),
          ...(resolution.data.costCents !== null ? { resolutionCostCents: resolution.data.costCents } : {}),
        });
      }
    }
    artifactType = 'INSPECTION_FINDING'; artifactId = finding.id;
    const findingReasonCode = action === 'ACCEPT' ? 'INSPECTION_FINDING_ACCEPTED' : action === 'DISMISS' ? 'INSPECTION_FINDING_DISMISSED' : 'INSPECTION_FINDING_RESOLVED';
    result = { status: 'COMPLETED', reasonCode: findingReasonCode, blocks: [{ type: 'WORKFLOW_PROGRESS', id: `inspection-finding-updated-${finding.id}`, title: 'Inspection finding updated', status: 'COMPLETED', description: action === 'ACCEPT' ? 'It has been added to your home’s to-do work.' : 'The finding and any work linked to it are up to date.', details: [{ label: 'System', value: finding.homeSystem }, { label: 'Action', value: String(action).toLowerCase() }], actions: [receiptFollowUpAction('INSPECTION_FINDINGS')] }], suggestions: [] };
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's INSPECTION_FINDING_UPDATE entry.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `inspection-finding-refresh-failed-${finding.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'This update was saved to the inspection record. The findings list you were viewing could not refresh automatically -- ask "Show remaining inspection findings" to see its current state.',
        suggestions: ['Show remaining inspection findings'],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

// Group B recall-mutation follow-up (gap audit §17; FRD v1.163), the write sibling RECALL_REVIEW's
// own read slice (FRD v1.161) deferred. No batch mode -- unlike inspection findings, the traditional
// RecallMatchCard.tsx has no deck/batch UI to mirror, only per-card single actions.
async function confirmRecallMatchUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const matchId = parameters.recallMatchId;
  const action = parameters.recallMatchAction;
  if (typeof matchId !== 'string' || !['CONFIRM', 'DISMISS', 'RESOLVE'].includes(String(action))) throw Object.assign(new Error('The recall match action is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const match = await prisma.recallMatch.findFirst({ where: { id: matchId, propertyId: execution.propertyId }, include: { recall: true } });
  if (!match) throw Object.assign(new Error('The selected recall match is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const currentVersion = recallMatchVersion(match);
  const alreadyApplied = (action === 'CONFIRM' && Boolean(match.confirmedAt) && match.status === 'OPEN')
    || (action === 'DISMISS' && match.status === 'DISMISSED')
    || (action === 'RESOLVE' && match.status === 'RESOLVED');
  if (parameters.recallMatchContextVersion !== currentVersion && !alreadyApplied) throw Object.assign(new Error('This recall match changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  // Reported to the guidance engine exactly as the traditional recalls controller does (Guided Journey FRD, Phase 0).
  // The report is idempotent, so it also runs when the write was already applied (for example in the Desktop UI, where
  // the same report has already been made and is de-duplicated).
  let reportRow: RecallMatchReportRow = match;
  if (!alreadyApplied) {
    if (action === 'CONFIRM') reportRow = { ...match, ...(await confirmRecallMatch(execution.propertyId, match.id)) };
    else if (action === 'DISMISS') reportRow = { ...match, ...(await dismissRecallMatch(execution.propertyId, match.id)) };
    else {
      // Older proposals (before an edit) carry no resolution; they get the traditional dialog's default type.
      const resolution = RecallResolutionSchema.safeParse(parameters.recallResolution ?? RECALL_RESOLUTION_DEFAULT);
      if (!resolution.success) throw Object.assign(new Error('The resolution details are invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
      reportRow = {
        ...match,
        ...(await resolveRecallMatch({
          propertyId: execution.propertyId, matchId: match.id,
          resolutionType: resolution.data.resolutionType,
          resolutionNotes: resolution.data.resolutionNotes,
        })),
      };
    }
  }
  // A step the proposal carried is the only binding (re-read here, and tied to this match's item); a step it refused reports nothing; an action that never came from a
  // journey keeps the signal-family path, as the traditional page does.
  let journeyNote: string | null = null;
  const stepId = typeof parameters.guidanceStepId === 'string' ? parameters.guidanceStepId : null;
  if (stepId) {
    const bound = await resolveGuidanceRecallStep(execution.propertyId, stepId, action as RecallMatchReportAction, match.inventoryItemId ?? null);
    if (!bound.ok) journeyNote = bound.reason === 'STEP_DONE' ? 'This step was already done' : GUIDANCE_STEP_REFUSAL_TEXT[bound.reason];
    else journeyNote = (await reportRecallMatchStep(execution.propertyId, action as RecallMatchReportAction, reportRow, userId, { journeyId: bound.binding.journeyId }))
      ? 'This step is recorded as done' : 'This is saved, but the journey step could not be updated. Open the journey to check it';
  } else if (parameters.guidanceStepRefused === true) {
    journeyNote = 'This recall is not the one this journey step is about, so no journey step was updated';
  } else {
    await reportRecallMatchStep(execution.propertyId, action as RecallMatchReportAction, reportRow, userId);
  }
  const artifactType = 'RECALL_MATCH';
  const artifactId = match.id;
  const matchReasonCode = action === 'CONFIRM' ? 'RECALL_MATCH_CONFIRMED' : action === 'DISMISS' ? 'RECALL_MATCH_DISMISSED' : 'RECALL_MATCH_RESOLVED';
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: matchReasonCode,
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `recall-match-updated-${match.id}`, title: 'Recall match updated', status: 'COMPLETED',
      description: action === 'CONFIRM' ? 'The recall match now reflects a confirmed product identity.' : action === 'DISMISS' ? 'The recall match and any linked maintenance task were updated.' : 'The recall match now records how this recall was handled.',
      details: [{ label: 'Recall', value: match.recall.title }, { label: 'Action', value: String(action).toLowerCase() }, ...(journeyNote ? [{ label: 'Guided journey', value: journeyNote }] : [])],
      actions: [receiptFollowUpAction('RECALLS')],
    }], suggestions: [],
  };
  // Same reconciliation this whole arc's writes already use -- see ASK_MUTATION_IMPACT_MAP's RECALL_MATCH_UPDATE entry.
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'BOUNDARY', id: `recall-match-refresh-failed-${match.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
      body: 'This update was saved to the recall match. The recall matches list you were viewing could not refresh automatically -- ask "Show my open recall matches" to see its current state.',
      suggestions: ['Show my open recall matches'],
    });
  }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

// Ask Cozy Stage 3, Phase 7 write-path slice (implementation plan §13; FRD
// §31). Unlike INSPECTION_FINDING_UPDATE's three actions, none of which are
// each other's exact inverse, PropertySaleCaseService.setItemDecision is
// fully idempotent and unconditional (re-applying the same action is a safe
// no-op re-write, confirmed by reading its implementation before relying on
// this) -- so this handler does NOT need an "alreadyApplied" staleness
// bypass the way confirmInspectionFindingUpdate does; the contextVersion
// check below always applies, which is actually MORE important here since
// there is no idempotent-no-op safety net protecting a stale confirm from
// silently overwriting a decision (and its reason) made by someone else in
// the meantime.
async function confirmSellerPrepItemDecision(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const itemId = parameters.saleReadinessItemId;
  const action = parameters.saleReadinessItemAction;
  const reason = typeof parameters.saleReadinessItemReason === 'string' ? parameters.saleReadinessItemReason : undefined;
  if (typeof itemId !== 'string' || !['WAIVE', 'PURSUE', 'REOPEN', 'UNPURSUE'].includes(String(action))) {
    throw Object.assign(new Error('The seller-prep item decision is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  }
  const item = await prisma.saleReadinessItem.findFirst({
    where: { id: itemId, saleCase: { propertyId: execution.propertyId } },
    select: { id: true, title: true, status: true, updatedAt: true },
  });
  if (!item) throw Object.assign(new Error('The selected checklist item is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const currentVersion = sellerPrepItemContextVersion(item);
  if (parameters.saleReadinessItemContextVersion !== currentVersion) {
    throw Object.assign(new Error(saleReadinessItemConflictDescription(item)), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  await PropertySaleCaseService.setItemDecision(userId, execution.propertyId, item.id, action as 'WAIVE' | 'PURSUE' | 'REOPEN' | 'UNPURSUE', reason);
  const result: AskOperationResult = {
    status: 'COMPLETED',
    reasonCode: `SELLER_PREP_ITEM_${action}`,
    blocks: [{
      type: 'WORKFLOW_PROGRESS',
      id: `seller-prep-item-updated-${item.id}`,
      title: 'Seller-prep checklist item updated',
      status: 'COMPLETED',
      description: 'The shared seller-prep checklist was updated.',
      details: [{ label: 'Item', value: item.title }, { label: 'Decision', value: String(action).toLowerCase() }],
      actions: [receiptFollowUpAction('SELLER_PREP')],
    }],
    suggestions: [],
  };
  // IW-FRESH-003 fix: previously called no reconciliation mechanism at all
  // -- see ASK_MUTATION_IMPACT_MAP's SELLER_PREP_ITEM_DECISION entry.
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'BOUNDARY', id: `seller-prep-refresh-failed-${item.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
      body: 'This decision was saved to the shared seller-prep checklist. The checklist you were viewing could not refresh automatically -- ask "Check my sale readiness" to see its current state.',
      suggestions: ['Check my sale readiness'],
    });
  }
  return { result, artifactType: 'SALE_READINESS_ITEM', artifactId: item.id, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmGuidanceJourneyCreate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const candidate = GuidanceJourneyCommandInputSchema.safeParse(parameters.guidanceJourney);
    if (!candidate.success) {
      const error = new Error('The guided plan settings are invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    if (parameters.guidanceJourneyContextVersion !== await guidanceJourneyContextVersion(execution.propertyId, candidate.data)) {
      const error = new Error('The guided-plan scope changed while confirmation was open. Review the current home record and try again.');
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    const journey = await guidanceJourneyService.createUserInitiatedJourney(execution.propertyId, {
      scopeCategory: candidate.data.scopeCategory,
      scopeId: candidate.data.scopeId,
      issueType: candidate.data.issueType,
      inventoryItemId: candidate.data.inventoryItemId,
      serviceKey: candidate.data.serviceKey,
      customIssueLabel: candidate.data.label,
      sourceAskExecutionId: execution.id,
    }, userId);
    result = { status: 'COMPLETED', reasonCode: 'GUIDANCE_JOURNEY_CREATED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `guidance-journey-${journey.id}`, title: 'Guided plan started', status: 'COMPLETED', description: 'Your plan is saved to this home. You can stop and come back to it.', details: [{ label: 'Scope', value: candidate.data.label }, { label: 'Plan', value: candidate.data.issueType.replace(/_/g, ' ') }], actions: [receiptFollowUpAction('GUIDED_PLANS')] }], confirmation: null, suggestions: [] };
    artifactType = command.artifactType;
    artifactId = journey.id;
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all. No sibling declared in ASK_MUTATION_IMPACT_MAP (no "list my
    // guidance journeys" read exists) -- this still gets the explicit
    // sourceExecutionId refresh for free.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `guidance-journey-refresh-failed-${journey.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'The guided plan was started successfully. A result you were viewing could not refresh automatically -- show your guided journeys again to see its current state.',
        suggestions: [],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmQuoteComparisonCreate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const candidate = QuoteWorkspaceCommandInputSchema.safeParse(parameters.quoteWorkspace);
    if (!candidate.success) {
      const error = new Error('The comparison workspace settings are invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    if (parameters.quoteWorkspaceContextVersion !== await quoteWorkspaceContextVersion(execution.propertyId)) {
      const error = new Error('Quote workspaces changed while confirmation was open. Review the current comparison and try again.');
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    const created = await getOrCreateQuoteComparisonWorkspace(execution.propertyId, userId, candidate.data);
    const workspaceLabel = created.workspace.scopeSummary?.trim()
      || `${String(created.workspace.serviceCategory ?? candidate.data.serviceCategory).toLowerCase().replace(/_/g, ' ')} quote comparison`;
    result = {
      status: 'COMPLETED', reasonCode: created.reused ? 'QUOTE_COMPARISON_REUSED' : 'QUOTE_COMPARISON_CREATED',
      blocks: [{
        type: 'WORKFLOW_PROGRESS', id: `quote-workspace-${created.workspace.id}`, title: created.reused ? 'Existing comparison workspace opened' : 'Quote comparison workspace created', status: 'COMPLETED',
        description: 'No provider or quote was selected. Add the quotes you have, then review the comparison.',
        details: [{ label: 'Service', value: candidate.data.serviceCategory.toLowerCase().replace(/_/g, ' ') }, { label: 'Status', value: created.workspace.status.toLowerCase() }],
        actions: [receiptFollowUpAction('QUOTES')],
      }, {
        type: 'OUTPUT_ARTIFACTS', id: `quote-workspace-output-${created.workspace.id}`, title: 'Workspace record',
        items: [{
          artifactType: 'QUOTE_COMPARISON_WORKSPACE', artifactId: created.workspace.id,
          relationship: created.reused ? 'REUSED' : 'CREATED', label: workspaceLabel,
          status: created.workspace.status, createdAt: created.workspace.createdAt.toISOString(),
          navigation: null,
        }],
      }],
      confirmation: null, suggestions: [],
    };
    artifactType = command.artifactType;
    artifactId = created.workspace.id;
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's QUOTE_COMPARISON_CREATE entry.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `quote-comparison-create-refresh-failed-${created.workspace.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'The comparison workspace was saved. A result you were viewing could not refresh automatically -- show your quote comparison again to see its current state.',
        suggestions: [],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmHomeDeadlineMonitor(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const candidate = HomeDeadlineMonitorInputSchema.safeParse(parameters.homeDeadlineMonitor);
    if (!candidate.success) {
      const error = new Error('The expiration reminder settings are invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    let task;
    if (candidate.data.sourceType === 'MAINTENANCE') {
      task = await prisma.propertyMaintenanceTask.findFirst({ where: { id: candidate.data.sourceId, propertyId: execution.propertyId } });
      if (!task || task.status === MaintenanceTaskStatus.CANCELLED || !task.nextDueDate || parameters.maintenanceTaskVersion !== maintenanceTaskVersion(task)) {
        const error = new Error('This maintenance task changed while confirmation was open. Review the current task and try again.');
        (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
        throw error;
      }
    } else {
      // Unlike the MAINTENANCE branch above, this previously reused
      // candidate.data.dueDate/title from prep time with no recheck at all
      // -- editing or deleting the warranty/policy during the confirmation
      // window would silently create a reminder pinned to a stale
      // expiration date. Re-fetch the actual source record and require it
      // to match the version captured at prep time before proceeding.
      const currentSource = candidate.data.sourceType === 'WARRANTY'
        ? await prisma.warranty.findFirst({ where: { id: candidate.data.sourceId, propertyId: execution.propertyId } })
        : await prisma.insurancePolicy.findFirst({ where: { id: candidate.data.sourceId, propertyId: execution.propertyId } });
      await assertCoverageConflictFree(execution.propertyId, prisma, candidate.data.sourceType === 'WARRANTY'
        ? { warrantyId: candidate.data.sourceId }
        : { insurancePolicyId: candidate.data.sourceId });
      if (!currentSource || !currentSource.expiryDate || parameters.homeDeadlineSourceVersion !== homeDeadlineSourceVersion(currentSource as { id: string; expiryDate: Date | null; updatedAt: Date })) {
        const error = new Error(`This ${candidate.data.sourceType === 'WARRANTY' ? 'warranty' : 'insurance policy'} changed while confirmation was open. Review the current record and try again.`);
        (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
        throw error;
      }
      const actionKey = `ask-deadline:${candidate.data.sourceType}:${candidate.data.sourceId}`;
      task = await prisma.propertyMaintenanceTask.findUnique({ where: { propertyId_actionKey: { propertyId: execution.propertyId, actionKey } } });
      if (!task) {
        try {
          task = await PropertyMaintenanceTaskService.createUserTask(userId, execution.propertyId, { title: candidate.data.title, priority: MaintenanceTaskPriority.HIGH, nextDueDate: candidate.data.dueDate, actionKey });
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
          task = await prisma.propertyMaintenanceTask.findUnique({ where: { propertyId_actionKey: { propertyId: execution.propertyId, actionKey } } });
          if (!task) throw error;
        }
      } else if (task.nextDueDate?.toISOString().slice(0, 10) !== candidate.data.dueDate || task.status === MaintenanceTaskStatus.CANCELLED) {
        task = await PropertyMaintenanceTaskService.updateTask(userId, task.id, { nextDueDate: candidate.data.dueDate, status: MaintenanceTaskStatus.PENDING, priority: MaintenanceTaskPriority.HIGH });
      }
    }
    // Notification categories are property-wide switches (userId + property +
    // category + channel), not scoped to the single task/policy just
    // confirmed. Enabling both MAINTENANCE and MATERIAL_DEADLINE regardless
    // of which reminder was actually confirmed silently turns on emails for
    // an unrelated category the consent copy never disclosed. Enable only
    // the category the confirmed reminder belongs to.
    const deadlineCategory: 'MAINTENANCE' | 'MATERIAL_DEADLINE' = candidate.data.sourceType === 'MAINTENANCE' ? 'MAINTENANCE' : 'MATERIAL_DEADLINE';
    const property = await prisma.property.findUnique({ where: { id: execution.propertyId }, select: { timezone: true } });
    await upsertNotificationPreference(userId, { propertyId: execution.propertyId!, category: deadlineCategory, channel: 'EMAIL', enabled: true, cadence: 'IMMEDIATE', timezone: property?.timezone ?? 'UTC' });
    const maintenanceSource = candidate.data.sourceType === 'MAINTENANCE';
    result = { status: 'COMPLETED', reasonCode: maintenanceSource ? 'MAINTENANCE_MONITOR_ACTIVE' : 'HOME_DEADLINE_MONITOR_ACTIVE', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `home-deadline-${task.id}`, title: maintenanceSource ? 'Maintenance reminders are active' : 'Expiration reminder is active', status: 'COMPLETED', description: maintenanceSource ? 'The existing task now has in-app and email delivery preferences; no duplicate task was created.' : 'A dated obligation now drives in-app and email reminders.', details: [{ label: 'Reminder', value: task.title }, { label: 'Due', value: candidate.data.dueDate }, { label: maintenanceSource ? 'Reminder window' : 'Lead time', value: maintenanceSource ? 'Within 7 days of due date' : `${candidate.data.leadDays} days` }, { label: 'Channel', value: 'In-app plus email' }], actions: [] }], confirmation: null, suggestions: [] };
    artifactType = command.artifactType;
    artifactId = task.id;
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's HOME_DEADLINE_MONITOR entry
    // (the non-maintenance branch above creates/updates a real
    // PropertyMaintenanceTask, so MAINTENANCE_STATUS is a genuine sibling).
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `home-deadline-monitor-refresh-failed-${task.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'The reminder was saved successfully. A result you were viewing could not refresh automatically -- ask "What maintenance is still pending?" to see its current state.',
        suggestions: ['What maintenance is still pending?'],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmRefinanceRateMonitor(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const thresholdPct = parameters.thresholdPct;
    const product = parameters.product;
    if (typeof thresholdPct !== 'number' || (product !== 'FIXED_30_YEAR' && product !== 'FIXED_15_YEAR')) {
      const error = new Error('The monitor settings are invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    if (parameters.refinanceMonitorContextVersion !== await refinanceMonitorContextVersion(userId, execution.propertyId)) {
      const error = new Error('Mortgage-rate data or notification settings changed while confirmation was open. Review the current settings and try again.');
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    const monitor = await createOrUpdateRefinanceRateMonitor({
      userId, propertyId: execution.propertyId, thresholdPct,
      product: product as RefinanceRateMonitorProduct,
      cadence: NotificationCadence.IMMEDIATE,
      quietStart: typeof parameters.quietStart === 'string' ? parameters.quietStart : null,
      quietEnd: typeof parameters.quietEnd === 'string' ? parameters.quietEnd : null,
      timezone: typeof parameters.timezone === 'string' ? parameters.timezone : 'UTC',
    });
    result = {
      status: 'COMPLETED', reasonCode: 'RATE_MONITOR_ACTIVE',
      blocks: [refinanceMonitorBlock(monitor, 'Mortgage-rate monitor started')],
      confirmation: null, suggestions: [],
    };
    artifactType = 'REFINANCE_RATE_MONITOR';
    artifactId = monitor.id;
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's REFINANCE_RATE_MONITOR entry.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `refinance-monitor-refresh-failed-${monitor.id}`, title: 'Saved; list could not refresh',
        body: 'This monitor was saved. A refinance result you were viewing could not refresh automatically -- ask "Is refinancing worth reviewing now?" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('incident-claim.file', confirmClaimFile);

registerConfirmCapabilityHandler('incident-claim.transition', confirmClaimTransition);

registerConfirmCapabilityHandler('inspection-findings.update', confirmInspectionFindingUpdate);
registerConfirmCapabilityHandler('recalls.update', confirmRecallMatchUpdate);

registerConfirmCapabilityHandler('seller-prep.item-decision', confirmSellerPrepItemDecision);

registerConfirmCapabilityHandler('guidance.journey.create', confirmGuidanceJourneyCreate);

registerConfirmCapabilityHandler('quote-comparison.create', confirmQuoteComparisonCreate);

registerConfirmCapabilityHandler('home-deadline.monitor', confirmHomeDeadlineMonitor);

registerConfirmCapabilityHandler('refinance.monitor', confirmRefinanceRateMonitor);
