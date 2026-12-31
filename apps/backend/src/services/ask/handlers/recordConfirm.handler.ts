// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { isItemDateField, isItemDateText, itemDatePatch, itemDateWords, itemDateText } from '../support/itemDates';
import { findRoomNameClash } from '../../inventoryRoomRules';
import { PROPERTY_AREA_CAPTURE_FEATURE, PROPERTY_AREA_CAPTURE_OPERATION } from '../../../modules/propertyContext/catalog/featureRequirementRegistry';
import { getFactDefinition } from '../../../modules/propertyContext/catalog/factCatalog';
import { AskExecution, HouseholdRole, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { ASK_RESPONSE_SCHEMA_VERSION, type AskExecutionResponse, type EditAskConfirmation } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerConfirmCapabilityHandler, type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { captureFeatureContext, capturePropertyContextAreaBatch, PropertyContextCaptureValidationError, PropertyContextVersionConflictError } from '../../../modules/propertyContext/application/captureFeatureContext';
import { PropertyContextAccessDeniedError } from '../../../modules/propertyContext/application/getPropertyContext';
import { APIError } from '../../../middleware/error.middleware';
import { markDoNothingRunsStale } from '../../doNothingSimulator.service';
import { updateWarranty, WARRANTY_VERSION_CONFLICT } from '../../home-management.service';
import { HOME_EVENT_EDITOR_SELECT, homeEventEditorChanges, homeEventEditorFields, homeEventEditorPatch, homeEventEditorValues, validateHomeEventEditorAnswer, type HomeEventEditorRow } from '../support/homeEventEditor';
import { validateWarrantyEditorAnswer, warrantyEditorChanges, warrantyEditorPatch, warrantyEditorValues } from '../support/warrantyEditor';
import { correctionDisplay, correctionNormalized } from '../askCorrectionFields';
import { markCoverageAnalysisStale, markItemCoverageAnalysesStale } from '../../coverageAnalysis.service';
import { markReplaceRepairStale } from '../../replaceRepairAnalysis.service';
import { markRiskPremiumOptimizerStale } from '../../riskPremiumOptimizer.service';
import { humanDate } from '../askFormatting';
import { AreaCaptureAnswerSchema, areaCaptureError, areaCaptureStateFrom, areaEffectiveSkip } from '../handlers/propertySummary.handler';
import { areaCaptureProgress, otherAreasWithAskableFacts, areaFormTitle, areaLabel, areaEditBlock, areaProgressBlock, asInputJson, captureEventResult, ensurePropertyAccess, HOME_EVENT_CORRECTION_FIELDS, HOME_EVENT_LINK_FIELDS, HOME_EVENT_VISIBILITY_LABELS, HomeEventCorrectionInputSchema, HomeEventVisibilityInputSchema, HouseholdInvitationInputSchema, InventoryCreateInputSchema, InventoryItemCorrectionInputSchema, InvitableHouseholdRole, invitationRoleCopy, mapPersistedExecution, preservedExecutionHistory, propertySummary, RoomCreateInputSchema, RoomRenameInputSchema, WarrantyUpdateInputSchema, HomeEventUpdateInputSchema } from '../askHandlerSupport';
import { INVENTORY_NEW_ROOM_VALUE } from '../support/commandInputs';
import { homeEventContextVersion, homeEventCorrectionBlocker, homeEventCorrectionConfirmation, homeEventCorrectionValueError, homeEventFieldCurrent, homeEventFieldPatch, homeEventLinkOptions, homeEventsServiceForCapture, homeEventVisibilityBlocker, homeEventVisibilityConfirmation, householdService, householdWorkflowVersion, ROOM_CORRECTION_FIELDS, roomContextVersion, roomCorrectionNormalized, roomCorrectionValueError, roomFieldCurrent, roomFieldDisplay, roomRenameConfirmation, roomTypeLabel, warrantyContextVersion } from '../handlers/homeRecordWrites.handler';
import { warrantyExpiryReminderCandidates } from '../handlers/warranties.handler';
import { homeEventFollowUpCandidates } from '../handlers/homeRecordWrites.handler';
import { inventoryAddAnotherToRoomAction, inventoryAddItemAction, inventoryViewItemAction } from './inventoryAskActions';
import { INVENTORY_CORRECTION_FIELDS, INVENTORY_CORRECTION_NO_ROOM_VALUE, INVENTORY_NO_ROOM_VALUE, INVENTORY_ROOM_LINK_FIELD, inventoryCategoryLabel, inventoryCorrectionBlocker, inventoryCorrectionConfirmation, inventoryCreateBlocker, inventoryCreateRooms, inventoryFieldCurrent, inventoryFieldDisplay, inventoryFieldNormalized, inventoryFieldPatch, inventoryFieldValueError, inventoryItemContextVersion, inventoryMissingDetailCandidates, inventoryRoomLinkOptions, inventoryService, roomAddItemCandidates } from '../handlers/inventory.handler';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { recordDocumentPromotionOutcome, recordOperationalWorkOutcome } from '../../decisionPlatform/outcomeObservationService';
import { applyWriteBacks } from '../../inspectionWriteBack.service';
import { MaterialSpecService } from '../../materialSpec.service';
import { confirmPolicyFact } from '../../insurancePolicyRecord.service';
import { transitionWorkItem } from '../../../modules/homeOperations/application/transitionWorkItem.usecase';
import { assertUserWorkItemTransition } from '../../../modules/homeOperations/domain/userGovernance';
import { snoozeWorkItem } from '../../../modules/homeOperations/application/snoozeWorkItem.usecase';
import { recordEvidence } from '../../../modules/homeOperations/application/recordEvidence.usecase';
import { approveMaterialWorkItem, recordWorkEvent } from '../../../modules/homeOperations/infrastructure/workItemRepository';
import { assertMaterialApprovalEvidenceSatisfiesPolicy } from '../../homeOperationsMaterialApprovalEvidence.service';
import { completeAcceptedOperationalWorkItem } from '../../homeActionCompletion.service';
import { resolveWorkItemRecommendationSnapshotId } from '../../decisionPlatform/homeActionDecisionLineage';
import { confirmWarrantyRemoval } from './warrantyRemoval.handler';
import { confirmInventoryDelete } from './inventoryDeleteCommands.handler';
import { confirmItemDocument } from './inventoryDocumentCommands.handler';
import { confirmRoomDetail } from './roomDetailCommands.handler';
import { roomFloorName } from '../support/roomFloors';
import { receiptFollowUpAction } from '../support/receiptFollowUps';

const materialSpecService = new MaterialSpecService();

async function confirmDocumentPromotionConfirm(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const kind = parameters.documentPromotionKind;
    const candidateId = parameters.documentPromotionId;
    const parentId = parameters.documentPromotionParentId;
    const decision = parameters.documentPromotionDecision;
    if (typeof candidateId !== 'string' || typeof parentId !== 'string' || !['CONFIRM', 'REJECT'].includes(String(decision))) throw Object.assign(new Error('The document-promotion decision is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    if (kind === 'MATERIAL_EXTRACTION_REVIEW') {
      const review = await prisma.materialExtractionReview.findFirst({ where: { id: candidateId, materialSpecId: parentId, propertyId: execution.propertyId }, select: { id: true, status: true, candidateFields: true, updatedAt: true } });
      if (!review) throw Object.assign(new Error('The selected material extraction review is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
      const currentVersion = createHash('sha256').update(`${kind}:${review.id}:${review.updatedAt.toISOString()}`).digest('hex');
      if (review.status === 'NEEDS_REVIEW' && parameters.documentPromotionContextVersion !== currentVersion) throw Object.assign(new Error('This document candidate changed while confirmation was open.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
      if (review.status === 'NEEDS_REVIEW') await materialSpecService.reviewExtraction(execution.propertyId, parentId, review.id, userId, { status: decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED', reviewedFields: decision === 'CONFIRM' ? review.candidateFields as Record<string, unknown> : undefined, reviewNotes: `${decision === 'CONFIRM' ? 'Confirmed' : 'Rejected'} through Ask after explicit homeowner review.` });
      if (decision === 'CONFIRM') await recordDocumentPromotionOutcome({ propertyId: execution.propertyId, promotedEntityType: 'MATERIAL_SPEC', promotedEntityId: parentId, userId });
      artifactType = 'MATERIAL_EXTRACTION_REVIEW'; artifactId = review.id;
    } else if (kind === 'INSURANCE_POLICY_FACT') {
      const fact = await prisma.insurancePolicyFact.findFirst({ where: { id: candidateId, policyTerm: { propertyId: execution.propertyId, insurancePolicyId: parentId } }, include: { policyTerm: { include: { insurancePolicy: { select: { homeownerProfileId: true } } } } } });
      if (!fact) throw Object.assign(new Error('The selected policy fact is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
      const currentVersion = createHash('sha256').update(`${kind}:${fact.id}:${fact.updatedAt.toISOString()}`).digest('hex');
      if (fact.confirmationStatus === 'PENDING' && parameters.documentPromotionContextVersion !== currentVersion) throw Object.assign(new Error('This policy fact changed while confirmation was open.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
      if (fact.confirmationStatus === 'PENDING') await confirmPolicyFact({ policyId: parentId, factId: fact.id, homeownerProfileId: fact.policyTerm.insurancePolicy.homeownerProfileId, userId, confirmationStatus: decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED' });
      if (decision === 'CONFIRM') await recordDocumentPromotionOutcome({ propertyId: execution.propertyId, promotedEntityType: 'INSURANCE_POLICY_FACT', promotedEntityId: fact.id, userId });
      artifactType = 'INSURANCE_POLICY_FACT'; artifactId = fact.id;
    } else if (kind === 'INSPECTION_REPORT' && decision === 'CONFIRM') {
      const report = await prisma.inspectionReport.findFirst({ where: { id: candidateId, propertyId: execution.propertyId }, select: { id: true, status: true, updatedAt: true } });
      if (!report) throw Object.assign(new Error('The selected inspection report is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
      const currentVersion = createHash('sha256').update(`${kind}:${report.id}:${report.updatedAt.toISOString()}`).digest('hex');
      if (report.status === 'REVIEW_PENDING' && parameters.documentPromotionContextVersion !== currentVersion) throw Object.assign(new Error('This inspection report changed while confirmation was open.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
      if (report.status === 'REVIEW_PENDING') await applyWriteBacks(report.id, execution.propertyId, userId);
      await recordDocumentPromotionOutcome({ propertyId: execution.propertyId, promotedEntityType: 'INSPECTION_REPORT', promotedEntityId: report.id, userId });
      artifactType = 'INSPECTION_REPORT'; artifactId = report.id;
    } else throw Object.assign(new Error('This document-promotion action must be reviewed again.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    result = { status: 'COMPLETED', reasonCode: decision === 'CONFIRM' ? 'DOCUMENT_PROMOTION_CONFIRMED' : 'DOCUMENT_PROMOTION_REJECTED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `document-promotion-${candidateId}`, title: decision === 'CONFIRM' ? 'Document-derived record promoted' : 'Document candidate rejected', status: 'COMPLETED', description: decision === 'CONFIRM' ? 'The domain adapter applied the reviewed values and recorded a promotion outcome.' : 'The source evidence remains available, but its candidate values were not promoted.', details: [{ label: 'Candidate id', value: candidateId }, { label: 'Decision', value: String(decision).toLowerCase() }], actions: [receiptFollowUpAction('DOCUMENTS')] }], suggestions: [] };
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's DOCUMENT_PROMOTION_CONFIRM entry.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `document-promotion-refresh-failed-${candidateId}`, title: 'Saved; list could not refresh',
        body: 'This decision was saved to the record. The document review list you were viewing could not refresh automatically -- ask "Show remaining document reviews" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmOperationalWorkUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const workItemId = parameters.operationalWorkItemId;
    const action = parameters.operationalWorkAction;
    if (typeof workItemId !== 'string' || !['ACCEPT', 'DEFER', 'SNOOZE', 'COMPLETE', 'VERIFY', 'REOPEN'].includes(String(action))) throw Object.assign(new Error('The Operational Work command is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const observedResult = parameters.operationalWorkObservedResult;
    if (['COMPLETE', 'VERIFY'].includes(String(action)) && !['CONFIRMED_HEALTHY', 'NEEDS_ATTENTION', 'FAILED'].includes(String(observedResult))) throw Object.assign(new Error('The Operational Work completion result is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const item = await prisma.operationalWorkItem.findFirst({ where: { id: workItemId, propertyId: execution.propertyId }, include: { executions: true, sources: true } });
    if (!item) throw Object.assign(new Error('The selected Operational Work item is no longer available.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    const currentVersion = createHash('sha256').update(`${item.id}:${item.state}:${item.updatedAt.toISOString()}:${item.snoozedUntil?.toISOString() ?? ''}`).digest('hex');
    const alreadyApplied = action === 'ACCEPT' ? item.state === 'ACCEPTED' : action === 'DEFER' ? item.state === 'DEFERRED' : action === 'SNOOZE' ? item.snoozedUntil?.toISOString() === parameters.operationalWorkUntil : action === 'REOPEN' ? item.state === 'REOPENED' : ['VERIFIED', 'CLOSED'].includes(item.state);
    if (parameters.operationalWorkContextVersion !== currentVersion && !alreadyApplied) throw Object.assign(new Error('This work item changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    if (!alreadyApplied) {
      if (action === 'ACCEPT' || action === 'DEFER') {
        const target = action === 'ACCEPT' ? 'ACCEPTED' : 'DEFERRED'; assertUserWorkItemTransition(item, target);
        await transitionWorkItem({ workItemId: item.id, to: target, actorType: 'USER', actorUserId: userId, idempotencyKey: `ask:${execution.id}:operational-work:${action.toLowerCase()}`, timestampValue: action === 'DEFER' && typeof parameters.operationalWorkUntil === 'string' ? new Date(parameters.operationalWorkUntil) : undefined });
      } else if (action === 'SNOOZE') {
        if (typeof parameters.operationalWorkUntil !== 'string') throw Object.assign(new Error('The snooze date is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
        await snoozeWorkItem({ workItemId: item.id, snoozedUntil: new Date(parameters.operationalWorkUntil), actorUserId: userId, idempotencyKey: `ask:${execution.id}:operational-work:snooze` });
      } else if (action === 'REOPEN') {
        assertUserWorkItemTransition(item, 'REOPENED');
        await transitionWorkItem({ workItemId: item.id, to: 'REOPENED', actorType: 'USER', actorUserId: userId, idempotencyKey: `ask:${execution.id}:operational-work:reopen` });
      } else if (action === 'VERIFY') {
        if (!['LOW_CONSEQUENCE', 'MATERIAL_FINANCIAL'].includes(item.safetyTier)) throw Object.assign(new Error('This completion requires verified domain evidence and cannot be approved from homeowner attestation alone.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
        const evidenceEntityId = `ask:${execution.id}:completion-attestation`;
        await assertMaterialApprovalEvidenceSatisfiesPolicy(item, access.role, { evidenceType: 'USER_ATTESTATION', evidenceEntityId }, { observedResult: String(observedResult) });
        const evidence = await recordEvidence({
          workItemId: item.id,
          evidenceType: 'USER_ATTESTATION',
          evidenceEntityId,
          verificationStatus: 'PENDING',
          observedAt: new Date(),
          actorUserId: userId,
          idempotencyKey: `ask:${execution.id}:operational-work:verification-evidence`,
        });
        await prisma.operationalWorkEvidence.update({ where: { id: evidence.id }, data: { verificationStatus: 'VERIFIED' } });
        if (item.materialApprovalRequired) {
          await approveMaterialWorkItem(item.id, userId);
          await recordWorkEvent({ workItemId: item.id, eventType: 'WORK_APPROVED', actorType: 'USER', actorUserId: userId, idempotencyKey: `ask:${execution.id}:operational-work:approval`, payload: { evidenceId: evidence.id, decisionNote: 'Confirmed through Ask after explicit homeowner review.' } });
        }
        const verified = await transitionWorkItem({ workItemId: item.id, to: 'VERIFIED', actorType: 'USER', actorUserId: userId, idempotencyKey: `ask:${execution.id}:operational-work:verify` });
        await recordOperationalWorkOutcome({ propertyId: verified.propertyId, workItemId: verified.id, userId, costCents: null, recommendationSnapshotId: await resolveWorkItemRecommendationSnapshotId(verified.propertyId, verified.id) });
      } else await completeAcceptedOperationalWorkItem({
        workItemId: item.id,
        propertyId: execution.propertyId,
        userId,
        safetyTier: item.safetyTier,
        decisionLineage: null,
        recommendationSnapshotId: await resolveWorkItemRecommendationSnapshotId(execution.propertyId, item.id),
        observedResult: observedResult as 'CONFIRMED_HEALTHY' | 'NEEDS_ATTENTION' | 'FAILED',
        completedAt: new Date().toISOString(),
      });
    }
    artifactType = 'OPERATIONAL_WORK_ITEM'; artifactId = item.id;
    const workReasonCode = action === 'ACCEPT' ? 'OPERATIONAL_WORK_ACCEPTED' : action === 'DEFER' ? 'OPERATIONAL_WORK_DEFERRED' : action === 'SNOOZE' ? 'OPERATIONAL_WORK_SNOOZED' : action === 'VERIFY' ? 'OPERATIONAL_WORK_VERIFIED' : action === 'REOPEN' ? 'OPERATIONAL_WORK_REOPENED' : 'OPERATIONAL_WORK_COMPLETED';
    result = { status: 'COMPLETED', reasonCode: workReasonCode, blocks: [{ type: 'WORKFLOW_PROGRESS', id: `operational-work-updated-${item.id}`, title: action === 'VERIFY' ? 'Completion verified' : action === 'REOPEN' ? 'Action reopened' : 'Operational Work updated', status: 'COMPLETED', description: action === 'COMPLETE' ? 'The authoritative maintenance execution, Operational Work lifecycle, evidence, and outcome were reconciled.' : action === 'VERIFY' ? 'Your attestation was saved as verified evidence and this action is now complete.' : action === 'REOPEN' ? 'The reported completion was rejected and this action is active again.' : 'The Operational Work command was applied to the shared item.', details: [{ label: 'Work', value: item.title }, { label: 'Action', value: String(action).toLowerCase() }], actions: [receiptFollowUpAction('HOME_ACTIONS')] }], suggestions: [] };
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all -- see ASK_MUTATION_IMPACT_MAP's OPERATIONAL_WORK_UPDATE entry.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `operational-work-refresh-failed-${item.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'Your update was saved. The list you were viewing did not refresh, so ask "What needs my attention next?" to see its current state.',
        suggestions: ['What needs my attention next?'],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmHouseholdInvitation(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    if (access.role !== HouseholdRole.OWNER) {
      const error = new Error('Only a household owner can send this invitation.');
      (error as Error & { code?: string }).code = 'ASK_PERMISSION_REQUIRED';
      throw error;
    }
    const inviteEmail = parameters.inviteEmail;
    const inviteRole = parameters.inviteRole;
    const expectedHouseholdVersion = parameters.householdContextVersion;
    const currentHouseholdVersion = await householdWorkflowVersion(execution.propertyId);
    const candidate = HouseholdInvitationInputSchema.safeParse({ email: inviteEmail, role: inviteRole });
    if (!candidate.success || expectedHouseholdVersion !== currentHouseholdVersion) {
      const error = new Error(expectedHouseholdVersion !== currentHouseholdVersion
        ? 'Household access changed while this confirmation was open. Review the current household and try again.'
        : 'The household invitation settings are invalid.');
      (error as Error & { code?: string }).code = expectedHouseholdVersion !== currentHouseholdVersion
        ? 'ASK_CONTEXT_VERSION_CONFLICT'
        : 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const invite = await householdService.sendInvite(
      execution.propertyId,
      userId,
      candidate.data,
      { sourceAskExecutionId: execution.id },
    );
    result = {
      status: 'COMPLETED', reasonCode: 'HOUSEHOLD_INVITATION_PENDING',
      blocks: [{
        type: 'WORKFLOW_PROGRESS', id: `household-invite-${invite.id}`, title: 'Household invitation is pending', status: 'PENDING',
        description: 'The invitation record is ready. Access is not active until the recipient accepts it.',
        details: [
          { label: 'Recipient', value: invite.inviteeEmail },
          { label: 'Role', value: invitationRoleCopy(invite.role as InvitableHouseholdRole) },
          { label: 'Expires', value: humanDate(invite.expiresAt) ?? invite.expiresAt.toISOString() },
          { label: 'Access status', value: 'Pending acceptance' },
        ],
        actions: [],
      }],
      confirmation: null,
      suggestions: [],
    };
    artifactType = 'HOUSEHOLD_INVITE';
    artifactId = invite.id;
    // IW-FRESH-003 fix: previously called no reconciliation mechanism at
    // all. No sibling declared in ASK_MUTATION_IMPACT_MAP (no "list
    // household members" read exists) -- this still gets the explicit
    // sourceExecutionId refresh for free.
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'BOUNDARY', id: `household-invitation-refresh-failed-${invite.id}`, severity: 'CAUTION', title: 'Saved; list could not refresh',
        body: 'The invitation was saved successfully. A result you were viewing could not refresh automatically -- ask "Who currently has access to this home?" to see its current state.',
        suggestions: ['Who currently has access to this home?'],
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmInventoryItemCorrect(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const deleted = await confirmInventoryDelete(ctx);
  if (deleted) return deleted;
  const documentChange = await confirmItemDocument(ctx);
  if (documentChange) return documentChange;
  const completion = z.object({ itemId: z.string(), corrections: z.array(z.object({ field: z.enum(['name', 'installedOn', 'purchasedOn', 'lastServicedOn', 'condition', 'brand', 'model', 'serialNo', 'purchaseCostCents', 'replacementCostCents', 'notes', 'category', 'roomId']), value: z.string().nullable() })).min(1).max(13) }).safeParse(parameters.inventoryCompletion);
  if (completion.success) {
    const item = await prisma.inventoryItem.findFirst({ where: { id: completion.data.itemId, propertyId: execution.propertyId! } });
    if (!item) throw Object.assign(new Error('This inventory item is no longer available. It may have been deleted.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    const patch: Record<string, unknown> = {};
    const normalizedCorrections: Array<{ field: keyof typeof INVENTORY_CORRECTION_FIELDS; normalized: string | null }> = [];
    let alreadyApplied = true;
    for (const correction of completion.data.corrections) {
      const invalid = correction.value === null ? null : await inventoryFieldValueError(execution.propertyId!, correction.field, correction.value);
      if (invalid || (correction.value === null && ['name', 'category', 'roomId'].includes(correction.field))) throw Object.assign(new Error(invalid ?? 'This required detail cannot be cleared.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
      const normalized = correction.value === null ? null : inventoryFieldNormalized(correction.field, correction.value);
      const expected = correction.field === INVENTORY_ROOM_LINK_FIELD && normalized === INVENTORY_CORRECTION_NO_ROOM_VALUE ? null : normalized;
      // A date is compared at the precision it was given: "2021" is not the same as January 1, 2021.
      const current = isItemDateField(correction.field) && isItemDateText(expected) ? itemDateText(item, correction.field) : inventoryFieldCurrent(item, correction.field);
      if (current !== expected) alreadyApplied = false;
      Object.assign(patch, normalized === null ? (isItemDateField(correction.field) ? itemDatePatch(correction.field, null) : { [correction.field]: null }) : inventoryFieldPatch(correction.field, normalized));
      normalizedCorrections.push({ field: correction.field, normalized });
    }
    // Cross-field rules must see the complete proposed record. For example,
    // assigning a room and changing to a room-required category in the same
    // editor save is valid regardless of field order.
    const proposedItem = { ...item, ...patch };
    for (const correction of normalizedCorrections) {
      const blocker = correction.normalized === null ? null : await inventoryCorrectionBlocker(execution.propertyId!, proposedItem, correction.field, correction.normalized);
      if (blocker) throw Object.assign(new Error(blocker), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    }
    if (!alreadyApplied && parameters.inventoryCorrectionContextVersion !== inventoryItemContextVersion(item)) throw Object.assign(new Error('This inventory item changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    if (!alreadyApplied) {
      await inventoryService.updateItem(execution.propertyId!, item.id, patch);
      await markCoverageAnalysisStale(execution.propertyId!);
      await markItemCoverageAnalysesStale(execution.propertyId!, item.id);
      await markReplaceRepairStale(execution.propertyId!, item.id);
      await markRiskPremiumOptimizerStale(execution.propertyId!);
      await markDoNothingRunsStale(execution.propertyId!);
    }
    const updated = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } });
    const result: AskOperationResult = { status: 'COMPLETED', reasonCode: 'INVENTORY_ITEM_DETAILS_COMPLETED', contextVersion: inventoryItemContextVersion(updated), blocks: [{ type: 'WORKFLOW_PROGRESS', id: `inventory-completed-${item.id}`, title: 'Inventory details updated', status: 'COMPLETED', description: `${completion.data.corrections.length} ${completion.data.corrections.length === 1 ? 'detail was' : 'details were'} saved.`, details: [{ label: 'Item', value: item.name }], actions: [{ id: 'view-inventory-item', label: 'View this item', interactionType: 'START_WORKFLOW' as const, message: `Show inventory item "${item.name}"`, operationId: 'INVENTORY_LOOKUP', style: 'PRIMARY' as const }] }], suggestions: [], suggestedNextActionCandidates: inventoryMissingDetailCandidates(updated, { propertyId: execution.propertyId!, sourceOperationId: 'INVENTORY_ITEM_CORRECT' }) };
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    return { result, artifactType: 'INVENTORY_ITEM', artifactId: item.id, refreshedExecutions: refresh.refreshedExecutions };
  }
  const candidate = InventoryItemCorrectionInputSchema.safeParse(parameters.inventoryCorrection);
  if (!candidate.success) throw Object.assign(new Error('The inventory correction is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { itemId, field, value, datePrecision, dateRangeEnd } = candidate.data;
  const invalid = await inventoryFieldValueError(execution.propertyId!, field, value);
  if (invalid || typeof value !== 'string') throw Object.assign(new Error(invalid ?? 'Enter the corrected value before confirming.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const normalized = inventoryFieldNormalized(field, value);
  const dynamicOptions = field === INVENTORY_ROOM_LINK_FIELD ? await inventoryRoomLinkOptions(execution.propertyId!) : undefined;
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId: execution.propertyId } });
  if (!item) throw Object.assign(new Error('This inventory item is no longer available. It may have been deleted.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  // A recovery retry of this same execution (receipt reclaimed after the
  // write below committed) sees the already-corrected value: treat it as
  // applied rather than misreporting the execution's own success as a
  // concurrent change. updateItem is a plain overwrite, so this is also the
  // only replay guard the write needs.
  const previous = inventoryFieldCurrent(item, field);
  const valueAlreadyApplied = previous === (field === INVENTORY_ROOM_LINK_FIELD ? (normalized === INVENTORY_CORRECTION_NO_ROOM_VALUE ? null : normalized) : normalized);
  const storedRangeEnd = (item as Record<string, unknown>)[`${field}RangeEnd`];
  const storedRangeEndDay = storedRangeEnd instanceof Date ? storedRangeEnd.toISOString().slice(0, 10) : storedRangeEnd ? String(storedRangeEnd).slice(0, 10) : null;
  const precisionAlreadyApplied = !datePrecision || !(`${field}Precision` in item) || ((item as Record<string, unknown>)[`${field}Precision`] === datePrecision
    && (!dateRangeEnd || storedRangeEndDay === dateRangeEnd));
  const alreadyApplied = valueAlreadyApplied && precisionAlreadyApplied;
  if (!alreadyApplied && parameters.inventoryCorrectionContextVersion !== inventoryItemContextVersion(item)) {
    throw Object.assign(new Error('This inventory item changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  if (!alreadyApplied) {
    const combinedBlocker = await inventoryCorrectionBlocker(execution.propertyId!, item, field, normalized);
    if (combinedBlocker) throw Object.assign(new Error(combinedBlocker), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    const precisionPatch = datePrecision && (field === 'installedOn' || field === 'purchasedOn')
      ? { [`${field}Precision`]: datePrecision, [`${field}RangeEnd`]: dateRangeEnd ? new Date(`${dateRangeEnd}T00:00:00.000Z`) : null }
      : {};
    await inventoryService.updateItem(execution.propertyId!, item.id, { ...inventoryFieldPatch(field, normalized), ...precisionPatch });
    // The traditional item PATCH controller (not the service) marks these five analyses stale; repeat them so an
    // Ask correction has the same downstream effect (a changed date, cost or condition alters replace-or-repair,
    // coverage and risk analyses).
    await markCoverageAnalysisStale(execution.propertyId!);
    await markItemCoverageAnalysesStale(execution.propertyId!, item.id);
    await markReplaceRepairStale(execution.propertyId!, item.id);
    await markRiskPremiumOptimizerStale(execution.propertyId!);
    await markDoNothingRunsStale(execution.propertyId!);
  }
  const updated = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } });
  const meta = INVENTORY_CORRECTION_FIELDS[field];
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'INVENTORY_ITEM_CORRECTED', contextVersion: inventoryItemContextVersion(updated),
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `inventory-corrected-${item.id}`, title: 'Inventory record updated', status: 'COMPLETED',
      description: 'Your home record has the new details.',
      details: [{ label: 'Item', value: updated.name }, { label: 'Field', value: meta.label }, { label: 'Previous value', value: alreadyApplied ? 'Already corrected' : inventoryFieldDisplay(field, previous, dynamicOptions) }, { label: 'New value', value: inventoryFieldDisplay(field, normalized, dynamicOptions) }],
      actions: [inventoryViewItemAction(updated.name)],
    }],
    suggestions: [],
    // After a correction, offer the details this same item is still missing (the field just corrected is no longer missing).
    suggestedNextActionCandidates: inventoryMissingDetailCandidates(updated, { propertyId: execution.propertyId!, sourceOperationId: 'INVENTORY_ITEM_CORRECT' }),
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `inventory-refresh-failed-${item.id}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'This correction was saved to your inventory record. The result you were viewing could not refresh automatically -- ask "Show my home inventory" to see its current state.',
    });
  }
  return { result, artifactType: 'INVENTORY_ITEM', artifactId: item.id, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('inventory.item-correct', confirmInventoryItemCorrect);

async function confirmHomeEventCorrect(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const candidate = HomeEventCorrectionInputSchema.safeParse(parameters.homeEventCorrection);
  if (!candidate.success) throw Object.assign(new Error('The timeline correction is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { eventId, field, value } = candidate.data;
  const invalid = await homeEventCorrectionValueError(execution.propertyId!, field, value);
  if (invalid || typeof value !== 'string') throw Object.assign(new Error(invalid ?? 'Enter the corrected value before confirming.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const normalized = correctionNormalized(HOME_EVENT_CORRECTION_FIELDS[field], value);
  // updateHomeEvent has no idempotency of its own and supersedes every time:
  // a lease-reclaim retry must find this execution's own replacement first.
  const correctionKey = `ask-correction:${execution.id}`;
  const finish = async (replacement: { id: string; title: string; type?: string | null; revision?: number | null; amount?: unknown; inventoryItemId?: string | null }): Promise<ConfirmCapabilityResult> => {
    const result = captureEventResult(execution.propertyId!, replacement, true);
    // Re-evaluated from the complete replacement record: a corrected type, amount or item changes what is still missing.
    result.suggestedNextActionCandidates = await homeEventFollowUpCandidates(replacement, { propertyId: execution.propertyId!, sourceOperationId: 'HOME_EVENT_CORRECT' });
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `home-event-refresh-failed-${replacement.id}`, title: 'Saved; view could not refresh',
        body: 'This correction was saved to your home timeline. The result you were viewing could not refresh automatically -- ask "Show my home timeline" to see its current state.',
        severity: 'CAUTION',
      });
    }
    return { result, artifactType: 'HOME_EVENT', artifactId: replacement.id, refreshedExecutions: refresh.refreshedExecutions };
  };
  const findWinner = () => prisma.homeEvent.findFirst({ where: { propertyId: execution.propertyId, idempotencyKey: correctionKey } });
  const already = await findWinner();
  if (already) return finish(already);
  const current = await prisma.homeEvent.findFirst({
    where: { id: eventId, propertyId: execution.propertyId, isCurrent: true, deletedAt: null },
    select: { id: true, title: true, revision: true, visibility: true, createdById: true, datePrecision: true, type: true, roomId: true, inventoryItemId: true },
  });
  if (!current || (current.visibility === 'PRIVATE' && current.createdById !== userId)) {
    throw Object.assign(new Error('This timeline event is no longer available. It may have been corrected or removed.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  if (parameters.homeEventCorrectionContextVersion !== homeEventContextVersion(current)) {
    throw Object.assign(new Error('This timeline event changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  const blocker = homeEventCorrectionBlocker(current, field);
  if (blocker) throw Object.assign(new Error(blocker), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const patch = homeEventFieldPatch(field, normalized);
  try {
    const replacement = await homeEventsServiceForCapture.updateHomeEvent(
      execution.propertyId!, current.id,
      { ...patch, correctionReason: 'Corrected through Ask after homeowner confirmation.' },
      userId, { idempotencyKey: correctionKey },
    );
    return finish(replacement);
  } catch (error) {
    // Same two race recoveries as confirmCaptureEvent: the winner's whole
    // supersede+create transaction commits atomically, so re-reading by this
    // execution's key finds it.
    if ((error instanceof APIError && error.code === 'HOME_EVENT_NOT_FOUND') || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      const winner = await findWinner();
      if (winner) return finish(winner);
      if (error instanceof APIError) throw Object.assign(new Error('The event to correct is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    }
    throw error;
  }
}

registerConfirmCapabilityHandler('home-event.correct', confirmHomeEventCorrect);

async function confirmHomeEventVisibility(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const candidate = HomeEventVisibilityInputSchema.safeParse(parameters.homeEventVisibility);
  if (!candidate.success || candidate.data.value === null) throw Object.assign(new Error('The visibility to save is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { eventId, value: proposed } = candidate.data;
  const current = await prisma.homeEvent.findFirst({
    where: { id: eventId, propertyId: execution.propertyId, isCurrent: true, deletedAt: null },
    select: { id: true, title: true, revision: true, visibility: true, createdById: true },
  });
  if (!current || (current.visibility === 'PRIVATE' && current.createdById !== userId)) {
    throw Object.assign(new Error('This timeline event is no longer available. It may have been corrected or removed.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  const alreadyApplied = current.visibility === proposed;
  if (!alreadyApplied) {
    const blocker = homeEventVisibilityBlocker(userId, current.createdById, current.visibility, proposed);
    if (blocker) throw Object.assign(new Error(blocker), { code: 'ASK_PERMISSION_REQUIRED' });
    if (parameters.homeEventVisibilityContextVersion !== homeEventContextVersion(current)) {
      throw Object.assign(new Error('This timeline event changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    }
    await homeEventsServiceForCapture.setVisibility({ propertyId: execution.propertyId!, eventId: current.id, visibility: proposed });
  }
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'HOME_EVENT_VISIBILITY_CHANGED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `home-event-visibility-${current.id}`, title: alreadyApplied ? 'Visibility already set' : 'Visibility changed', status: 'COMPLETED',
      description: 'The timeline event was updated.',
      details: [{ label: 'Event', value: current.title }, { label: 'Previous visibility', value: alreadyApplied ? 'Already set' : HOME_EVENT_VISIBILITY_LABELS[current.visibility] ?? current.visibility }, { label: 'New visibility', value: HOME_EVENT_VISIBILITY_LABELS[proposed] ?? proposed }],
      actions: [receiptFollowUpAction('TIMELINE')],
    }],
    suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `home-event-visibility-refresh-failed-${current.id}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'This visibility change was saved to the timeline event. The result you were viewing could not refresh automatically -- ask "Show my home timeline" to see its current state.',
    });
  }
  return { result, artifactType: 'HOME_EVENT', artifactId: current.id, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('home-event.visibility', confirmHomeEventVisibility);

async function confirmHomeEventUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const candidate = HomeEventUpdateInputSchema.safeParse(parameters.homeEventUpdate);
  if (!candidate.success) throw Object.assign(new Error('The timeline update is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { eventId, changes } = candidate.data;
  const propertyId = execution.propertyId!;
  // ONE idempotency key for the whole multi-field edit: a lease-reclaim retry must find this execution's own replacement first.
  const correctionKey = `ask-correction:${execution.id}`;
  const refreshAfter = async (result: AskOperationResult, savedId: string, artifactId: string): Promise<ConfirmCapabilityResult> => {
    const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `home-event-refresh-failed-${savedId}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
        body: 'These changes were saved to your home timeline. The result you were viewing could not refresh automatically -- ask "Show my home timeline" to see its current state.',
      });
    }
    return { result, artifactType: 'HOME_EVENT', artifactId, refreshedExecutions: refresh.refreshedExecutions };
  };
  const finishReplacement = async (replacement: { id: string; title: string; type?: string | null; revision?: number | null; amount?: unknown; inventoryItemId?: string | null }) => {
    const result = captureEventResult(propertyId, replacement, true);
    // Re-evaluated from the complete replacement record: a changed type, amount or item changes what is still missing.
    result.suggestedNextActionCandidates = await homeEventFollowUpCandidates(replacement, { propertyId, sourceOperationId: 'HOME_EVENT_UPDATE' });
    return refreshAfter(result, replacement.id, replacement.id);
  };
  const findWinner = () => prisma.homeEvent.findFirst({ where: { propertyId, idempotencyKey: correctionKey } });
  const already = await findWinner();
  if (already) return finishReplacement(already);
  const current = await prisma.homeEvent.findFirst({
    where: { id: eventId, propertyId, isCurrent: true, deletedAt: null }, select: HOME_EVENT_EDITOR_SELECT,
  });
  if (!current || (current.visibility === 'PRIVATE' && current.createdById !== userId)) {
    throw Object.assign(new Error('This timeline event is no longer available. It may have been edited or removed.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  const row = current as HomeEventEditorRow;
  const original = homeEventEditorValues(row);
  const visibilityOnly = Object.keys(changes).length === 1 && 'visibility' in changes;
  // A visibility-only change is an in-place overwrite, so a retry that already landed is simply done.
  const alreadyApplied = visibilityOnly && original.visibility === changes.visibility;
  if (!alreadyApplied && parameters.homeEventUpdateContextVersion !== homeEventContextVersion(row)) {
    throw Object.assign(new Error('This timeline event changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  // Every rule is re-run against live data at confirm: disabled fields, link options, the title floor and the creator-only Private rule.
  const fields = await homeEventEditorFields(propertyId, row, userId);
  const { values, errors } = validateHomeEventEditorAnswer(fields, original, { ...original, ...changes }, { userId, createdById: row.createdById });
  const firstError = Object.values(errors)[0];
  if (firstError) {
    throw Object.assign(new Error(firstError), { code: errors.visibility ? 'ASK_PERMISSION_REQUIRED' : 'ASK_INVALID_CONFIRMATION_EDIT' });
  }
  const changed = homeEventEditorChanges(fields, original, values);
  if (visibilityOnly) {
    if (!alreadyApplied) await homeEventsServiceForCapture.setVisibility({ propertyId, eventId: row.id, visibility: values.visibility as 'PRIVATE' | 'HOUSEHOLD' | 'RESALE_PACK' });
    const result: AskOperationResult = {
      status: 'COMPLETED', reasonCode: 'HOME_EVENT_UPDATED',
      blocks: [{
        type: 'WORKFLOW_PROGRESS', id: `home-event-updated-${row.id}`, title: alreadyApplied ? 'Visibility already set' : 'Event updated', status: 'COMPLETED',
        description: 'The timeline event was updated; no new revision was created.',
        details: [{ label: 'Event', value: row.title }, ...(alreadyApplied ? [{ label: 'Changes', value: 'Already saved' }] : changed.map((change) => ({ label: change.label, value: `${change.before} \u2192 ${change.after}` })))],
        actions: [receiptFollowUpAction('TIMELINE')],
      }],
      suggestions: [],
    };
    return refreshAfter(result, row.id, row.id);
  }
  try {
    const replacement = await homeEventsServiceForCapture.updateHomeEvent(
      propertyId, row.id,
      { ...homeEventEditorPatch(Object.keys(changes), values), correctionReason: 'Edited through Ask after homeowner confirmation.' },
      userId, { idempotencyKey: correctionKey },
    );
    return finishReplacement(replacement);
  } catch (error) {
    // Same two race recoveries as confirmHomeEventCorrect: the winner's whole supersede+create transaction commits atomically.
    if ((error instanceof APIError && error.code === 'HOME_EVENT_NOT_FOUND') || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      const winner = await findWinner();
      if (winner) return finishReplacement(winner);
      if (error instanceof APIError) throw Object.assign(new Error('The event to edit is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    }
    throw error;
  }
}

registerConfirmCapabilityHandler('home-event.update', confirmHomeEventUpdate);

async function confirmWarrantyUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  const removal = await confirmWarrantyRemoval(ctx);
  if (removal) return removal;
  if (access.role === HouseholdRole.VIEWER) throw Object.assign(new Error('A contributor or owner is required to change a warranty.'), { code: 'ASK_PERMISSION_REQUIRED' });
  const candidate = WarrantyUpdateInputSchema.safeParse(parameters.warrantyUpdate);
  if (!candidate.success) throw Object.assign(new Error('The warranty update is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { warrantyId, changes } = candidate.data;
  const warranty = await prisma.warranty.findFirst({
    where: { id: warrantyId, propertyId: execution.propertyId },
    include: { homeownerProfile: { select: { id: true, userId: true } } },
  });
  if (!warranty) throw Object.assign(new Error('This warranty is no longer available. It may have been deleted.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  // Ownership is re-verified at execution time: updateWarranty is scoped to the owning homeownerProfile, and Ask must not widen that.
  if (warranty.homeownerProfile.userId !== userId) {
    throw Object.assign(new Error('Only the household member who added this warranty can change it.'), { code: 'ASK_PERMISSION_REQUIRED' });
  }
  const original = warrantyEditorValues(warranty);
  // A recovery retry of this same execution sees the already-saved values.
  const alreadyApplied = Object.entries(changes).every(([key, value]) => original[key] === value);
  if (!alreadyApplied && parameters.warrantyUpdateContextVersion !== warrantyContextVersion(warranty)) {
    throw Object.assign(new Error('This warranty changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  }
  const merged = { ...original, ...changes };
  const { values, errors } = validateWarrantyEditorAnswer(merged);
  const firstError = Object.values(errors)[0];
  if (firstError) throw Object.assign(new Error(firstError), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const changed = warrantyEditorChanges(original, values);
  if (!alreadyApplied) {
    // Narrowed scalar patch of only the confirmed keys, written as one compare-and-swap on the version the review was built from.
    try {
      await updateWarranty(warranty.id, warranty.homeownerProfile.id, warrantyEditorPatch(Object.keys(changes), values) as never, { expectedUpdatedAt: warranty.updatedAt });
    } catch (caught) {
      if ((caught as { code?: string }).code === WARRANTY_VERSION_CONFLICT) {
        throw Object.assign(new Error('This warranty changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
      }
      throw caught;
    }
  }
  const updated = await prisma.warranty.findUniqueOrThrow({ where: { id: warranty.id } });
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'WARRANTY_UPDATED', contextVersion: warrantyContextVersion(updated),
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `warranty-updated-${warranty.id}`, title: 'Warranty updated', status: 'COMPLETED',
      description: 'The warranty was updated. Your coverage results will update too.',
      details: [
        { label: 'Warranty', value: updated.providerName },
        ...(alreadyApplied
          ? [{ label: 'Changes', value: 'Already saved' }]
          : changed.map((change) => ({ label: change.label, value: `${change.before} \u2192 ${change.after}` }))),
      ],
      actions: [receiptFollowUpAction('WARRANTIES')],
    }],
    suggestions: [],
    // The reminder deadline follows the expiry date, so only an expiry-date change can make a reminder worth offering.
    suggestedNextActionCandidates: 'expiryDate' in changes
      ? await warrantyExpiryReminderCandidates(updated, { propertyId: execution.propertyId!, sourceOperationId: 'WARRANTY_UPDATE', checkExistingReminder: true })
      : [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `warranty-refresh-failed-${warranty.id}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'These changes were saved to the warranty record. The result you were viewing could not refresh automatically -- ask "Show my warranties" to see its current state.',
    });
  }
  return { result, artifactType: 'WARRANTY', artifactId: warranty.id, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('warranty.update', confirmWarrantyUpdate);

async function confirmRoomRename(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  const deleted = await confirmInventoryDelete(ctx);
  if (deleted) return deleted;
  const roomDetail = await confirmRoomDetail(ctx);
  if (roomDetail) return roomDetail;
  if (access.role === HouseholdRole.VIEWER) throw Object.assign(new Error('A contributor or owner is required to change a room.'), { code: 'ASK_PERMISSION_REQUIRED' });
  const candidate = RoomRenameInputSchema.safeParse(parameters.roomRename);
  if (!candidate.success) throw Object.assign(new Error('The room correction is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { roomId, field, value } = candidate.data;
  const meta = ROOM_CORRECTION_FIELDS[field];
  const room = await prisma.inventoryRoom.findFirst({ where: { id: roomId, propertyId: execution.propertyId } });
  if (!room) throw Object.assign(new Error('This room is no longer available. It may have been deleted.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const proposed = typeof value === 'string' ? roomCorrectionNormalized(field, value) : '';
  const previous = roomFieldCurrent(room, field);
  // A recovery retry of this same execution sees the already-applied value.
  const alreadyApplied = proposed.length > 0 && previous === proposed;
  if (!alreadyApplied) {
    const invalid = await roomCorrectionValueError(execution.propertyId!, room.id, field, value);
    if (invalid) throw Object.assign(new Error(invalid), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    if (parameters.roomRenameContextVersion !== roomContextVersion(room)) {
      throw Object.assign(new Error('This room changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    }
    // Narrowed to the one field being corrected.
    const patch = field === 'floorLevel' ? { floorLevel: Number(proposed) } : field === 'type' ? { type: proposed } : { name: proposed };
    try {
      await inventoryService.updateRoom(execution.propertyId!, room.id, patch);
    } catch (error) {
      if (error instanceof APIError && error.code === 'ROOM_ALREADY_EXISTS') throw Object.assign(new Error('Another room in this home already has that name.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
      throw error;
    }
    // The traditional PATCH controller (not the service) marks these stale;
    // repeat them so an Ask correction has the same downstream effect.
    await markCoverageAnalysisStale(execution.propertyId!);
    await markRiskPremiumOptimizerStale(execution.propertyId!);
    await markDoNothingRunsStale(execution.propertyId!);
  }
  const renamed = field === 'name';
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: renamed ? 'ROOM_RENAMED' : 'ROOM_CORRECTED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `room-${renamed ? 'renamed' : 'corrected'}-${room.id}`, title: renamed ? 'Room renamed' : 'Room updated', status: 'COMPLETED',
      description: 'Your home record has the new details.',
      details: renamed
        ? [{ label: 'Previous name', value: alreadyApplied ? 'Already renamed' : room.name }, { label: 'New name', value: proposed }]
        : [{ label: 'Room', value: room.name }, { label: 'Field', value: meta.label }, { label: 'Previous value', value: alreadyApplied ? 'Already corrected' : roomFieldDisplay(field, previous) }, { label: 'New value', value: roomFieldDisplay(field, proposed) }],
      actions: [receiptFollowUpAction('ROOMS')],
    }],
    suggestions: [],
    suggestedNextActionCandidates: roomAddItemCandidates({ id: room.id, name: renamed ? proposed : room.name }, { propertyId: execution.propertyId!, sourceOperationId: 'ROOM_RENAME' }),
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `room-refresh-failed-${room.id}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: `This ${renamed ? 'rename' : 'correction'} was saved to the room record. The result you were viewing could not refresh automatically -- ask "Show my rooms" to see its current state.`,
    });
  }
  return { result, artifactType: 'INVENTORY_ROOM', artifactId: room.id, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('room.rename', confirmRoomRename);

async function confirmRoomCreate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw Object.assign(new Error('A contributor or owner is required to add a room.'), { code: 'ASK_PERMISSION_REQUIRED' });
  const candidate = RoomCreateInputSchema.safeParse(parameters.roomCreate);
  if (!candidate.success) throw Object.assign(new Error('The room to add is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const { type, name, floorLevel } = candidate.data;
  const propertyId = execution.propertyId!;
  // Compared by name key (case and extra spaces ignored), the same rule the review applied.
  const clash = await findRoomNameClash(propertyId, name);
  const existing = clash ? await prisma.inventoryRoom.findUnique({ where: { id: clash.id }, select: { id: true, createdAt: true } }) : null;
  let roomId: string;
  let alreadyAdded = false;
  if (existing) {
    // createRoom has no idempotency key: a same-named room created since this execution began is this execution's own
    // earlier write (a lease-reclaim retry), not a clash with something else.
    if (existing.createdAt.getTime() < execution.createdAt.getTime()) {
      throw Object.assign(new Error(`A room named "${clash!.name}" already exists in this home.`), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
    }
    roomId = existing.id;
    alreadyAdded = true;
  } else {
    try {
      const created = await inventoryService.createRoom(propertyId, { type, name, floorLevel });
      roomId = created.id;
    } catch (error) {
      if (error instanceof APIError && error.code === 'ROOM_ALREADY_EXISTS') throw Object.assign(new Error(`A room named "${name}" already exists in this home.`), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
      throw error;
    }
    // The traditional POST controller (not the service) marks these stale; repeat them for the same downstream effect.
    await markCoverageAnalysisStale(propertyId);
    await markRiskPremiumOptimizerStale(propertyId);
    await markDoNothingRunsStale(propertyId);
  }
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'ROOM_CREATED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `room-created-${roomId}`, title: alreadyAdded ? 'Room already added' : 'Room added', status: 'COMPLETED',
      description: 'The room is now part of your home record.',
      details: [{ label: 'Room name', value: name }, { label: 'Type', value: roomTypeLabel(type) }, ...(floorLevel !== null ? [{ label: 'Floor', value: roomFloorName(floorLevel) }] : [])],
      actions: [],
    }],
    suggestions: [],
    suggestedNextActionCandidates: roomAddItemCandidates({ id: roomId, name }, { propertyId, sourceOperationId: 'ROOM_CREATE' }),
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `room-refresh-failed-${roomId}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'This room was added to the record. The result you were viewing could not refresh automatically -- ask "Show my rooms" to see its current state.',
    });
  }
  return { result, artifactType: 'INVENTORY_ROOM', artifactId: roomId, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('room.create', confirmRoomCreate);

async function confirmInventoryItemCreate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw Object.assign(new Error('A contributor or owner is required to add inventory items.'), { code: 'ASK_PERMISSION_REQUIRED' });
  const candidate = InventoryCreateInputSchema.safeParse(parameters.inventoryCreate);
  if (!candidate.success) throw Object.assign(new Error('The item to add is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
  const input = candidate.data;
  const propertyId = execution.propertyId!;
  const rooms = await inventoryCreateRooms(propertyId);
  const refuse = (message: string) => Object.assign(new Error(message), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  // createItem has no idempotency key: a same-named, same-category item created since this execution began is this
  // execution's own earlier write (a lease-reclaim retry). Checked first so the writer's own duplicate-appliance rule
  // cannot misreport that retry as a clash.
  const earlier = await prisma.inventoryItem.findFirst({
    where: { propertyId, name: input.name, category: input.category, createdAt: { gte: execution.createdAt } },
    select: { id: true },
  });
  // Written with the item, so neither is left without the other.
  const newRoom = input.roomId === INVENTORY_NEW_ROOM_VALUE && input.newRoomType && input.newRoomName ? { type: input.newRoomType, name: input.newRoomName } : null;
  let itemId: string;
  let alreadyAdded = false;
  if (earlier) {
    itemId = earlier.id;
    alreadyAdded = true;
  } else {
    const blocker = await inventoryCreateBlocker(propertyId, input, rooms);
    if (blocker) throw refuse(`${blocker.title}. ${blocker.body}`);
    try {
      const created = await inventoryService.createItem(propertyId, {
        name: input.name, category: input.category,
        roomId: input.roomId === INVENTORY_NO_ROOM_VALUE || newRoom ? null : input.roomId,
        ...(newRoom ? { newRoom } : {}),
        brand: input.brand, model: input.model, condition: input.condition,
        serialNo: input.serialNo, ...(input.purchasedOn ? itemDatePatch('purchasedOn', input.purchasedOn) : { purchasedOn: null }), ...(input.installedOn ? itemDatePatch('installedOn', input.installedOn) : {}), lastServicedOn: input.lastServicedOn,
        purchaseCostCents: input.purchaseCostUsd === null ? null : Math.round(input.purchaseCostUsd * 100),
        replacementCostCents: input.replacementCostUsd === null ? null : Math.round(input.replacementCostUsd * 100),
        notes: input.notes,
      }, userId);
      itemId = created.id;
    } catch (error) {
      if (error instanceof APIError && error.statusCode < 500) throw refuse(error.message);
      throw error;
    }
    // The traditional POST controller (not the service) marks these stale; repeat them for the same downstream effect.
    await markCoverageAnalysisStale(propertyId);
    await markRiskPremiumOptimizerStale(propertyId);
    await markDoNothingRunsStale(propertyId);
  }
  const createdRoomName = newRoom ? newRoom.name : input.roomId === INVENTORY_NO_ROOM_VALUE ? null : rooms.find((room) => room.id === input.roomId)?.name ?? null;
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'INVENTORY_ITEM_CREATED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `inventory-created-${itemId}`, title: alreadyAdded ? 'Item already added' : newRoom ? 'Room and item added' : 'Item added', status: 'COMPLETED',
      description: newRoom ? `${newRoom.name} and this item are now part of your home record.` : 'The item and the details you supplied are now part of your home record.',
      details: [{ label: 'Item name', value: input.name }, { label: 'Category', value: inventoryCategoryLabel(input.category) }, { label: 'Room', value: input.roomId === INVENTORY_NO_ROOM_VALUE ? 'No room (whole-home)' : createdRoomName ?? 'Recorded room' }, ...(input.brand ? [{ label: 'Brand', value: input.brand }] : []), ...(input.model ? [{ label: 'Model', value: input.model }] : []), ...(input.condition !== 'UNKNOWN' ? [{ label: 'Condition', value: input.condition }] : []), ...(input.serialNo ? [{ label: 'Serial number', value: input.serialNo }] : []), ...(input.purchasedOn ? [{ label: 'Purchase date', value: itemDateWords(input.purchasedOn) }] : []), ...(input.installedOn ? [{ label: 'Installation date', value: itemDateWords(input.installedOn) }] : []), ...(input.lastServicedOn ? [{ label: 'Last serviced', value: input.lastServicedOn }] : []), ...(input.purchaseCostUsd !== null ? [{ label: 'Purchase cost', value: `$${input.purchaseCostUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` }] : []), ...(input.replacementCostUsd !== null ? [{ label: 'Replacement cost', value: `$${input.replacementCostUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` }] : []), ...(input.notes ? [{ label: 'Notes', value: input.notes }] : [])],
      actions: [inventoryViewItemAction(input.name), createdRoomName ? inventoryAddAnotherToRoomAction(createdRoomName) : { ...inventoryAddItemAction(), label: 'Add another item', style: 'SECONDARY' as const }],
    }],
    // The item the homeowner just created is the exact target of the next details to add; typed candidates name it, so a chip can never
    // be re-read as a different item. The plain suggestion is only the fallback when the record is already complete.
    suggestions: [],
    // Only details still absent after the upfront form are suggested. No version is stamped (no extra read): the entity validator still
    // confirms the item exists in this property before anything is offered.
    suggestedNextActionCandidates: inventoryMissingDetailCandidates({ id: itemId, name: input.name, brand: input.brand, model: input.model, serialNo: input.serialNo, purchasedOn: input.purchasedOn }, { propertyId, sourceOperationId: 'INVENTORY_ITEM_CREATE' }),
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `inventory-refresh-failed-${itemId}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'This item was added to the record. The result you were viewing could not refresh automatically -- ask "Show my inventory" to see its current state.',
    });
  }
  return { result, artifactType: 'INVENTORY_ITEM', artifactId: itemId, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('inventory.create', confirmInventoryItemCreate);

async function confirmPropertyAreaCapture(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters } = ctx;
  const candidate = AreaCaptureAnswerSchema.safeParse(parameters.areaCapture);
  const state = areaCaptureStateFrom(parameters);
  if (!candidate.success || !state) throw areaCaptureError('ASK_CONFIRMATION_NOT_ACTIVE', 'The answer to save is invalid.');
  const propertyId = execution.propertyId;
  const stored = candidate.data;
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) throw areaCaptureError('ASK_PERMISSION_REQUIRED', 'A contributor or owner is required to add home details.');
  const confirmationVersion = typeof parameters.confirmationVersion === 'number' ? parameters.confirmationVersion : 1;
  const storedIdentity = 'captures' in stored ? `batch:${stored.scope}` : stored.requirementId;
  // One write per execution + reviewed area (or legacy question) + review version: a retry after a lost response returns the stored capture.
  const idempotencyKey = `ask-area-${createHash('sha256').update(`${execution.id}:${storedIdentity}:${confirmationVersion}`).digest('hex').slice(0, 40)}`;
  const earlier = await prisma.propertyContextCaptureReceipt.findUnique({ where: { propertyId_userId_idempotencyKey: { propertyId, userId, idempotencyKey } }, select: { id: true, result: true } });
  const alreadyApplied = Boolean(earlier?.result);
  let updatedFactKeys: string[];
  try {
    const capture = 'captures' in stored
      ? await capturePropertyContextAreaBatch(propertyId, userId, {
          scope: stored.scope, skipFactKeys: areaEffectiveSkip(new Set([...state.skipFactKeys, ...stored.unanswered]), new Set(state.excludedFactKeys)),
          expectedContextVersion: stored.expectedContextVersion, idempotencyKey, captures: stored.captures, ...(state.edit ? { edit: true } : {}),
        })
      : await captureFeatureContext(propertyId, userId, {
          requirementId: stored.requirementId, captureKey: stored.captureKey,
          featureKey: PROPERTY_AREA_CAPTURE_FEATURE, operationKey: PROPERTY_AREA_CAPTURE_OPERATION,
          // Identical to the question that was asked: the user's skips plus the server-owned exclusions, or the requirement id would not match.
          operationInput: { scope: stored.scope, skipFactKeys: areaEffectiveSkip(new Set(state.skipFactKeys), new Set(state.excludedFactKeys)) },
          expectedContextVersion: stored.expectedContextVersion, idempotencyKey, answer: stored.answer,
        }) as { updatedFactKeys?: string[] };
    updatedFactKeys = Array.isArray(capture.updatedFactKeys) ? capture.updatedFactKeys : [];
  } catch (error) {
    if (error instanceof PropertyContextVersionConflictError || (error instanceof Error && /no longer active/i.test(error.message))) {
      throw areaCaptureError('ASK_CONTEXT_VERSION_CONFLICT', 'The home record changed while you were reviewing. Start again from the area.');
    }
    if (error instanceof PropertyContextCaptureValidationError) throw areaCaptureError('ASK_INVALID_CONFIRMATION_EDIT', error.message);
    if (error instanceof PropertyContextAccessDeniedError) throw areaCaptureError('ASK_PERMISSION_REQUIRED', 'A contributor or owner is required to add home details.');
    throw error;
  }
  const writtenAreas = [...new Set(updatedFactKeys.map((key) => areaLabel(getFactDefinition(key).scope)))];
  // What was left blank or "not sure" is not asked again straight away.
  const skip = new Set([...state.skipFactKeys, ...state.laterFactKeys]);
  const progress = await areaCaptureProgress(userId, propertyId, state.scope, skip, new Set(state.excludedFactKeys));
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: 'AREA_CAPTURE_SAVED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `area-capture-saved-${'captures' in stored ? stored.scope.toLowerCase() : stored.requirementId}`, title: alreadyApplied ? 'Already saved' : state.edit ? 'Changes saved' : `${areaFormTitle(state.scope)} saved`, status: 'COMPLETED',
      description: alreadyApplied ? 'These details were already saved by this conversation; nothing was written again.' : state.edit ? 'Your home record has the new details.' : 'The reviewed area details are now part of your home record.',
      details: [...stored.rows, ...('captures' in stored ? [] : [{ label: 'Areas updated', value: (writtenAreas.length ? writtenAreas : stored.areas).join(', ') }])],
      actions: [],
    },
    state.edit ? areaEditBlock(state.scope, true) : areaProgressBlock(propertyId, state.scope, progress, progress.askable.length === 0, true, progress.askable.length === 0 ? await otherAreasWithAskableFacts(userId, propertyId, state.scope) : [])],
    suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'LIMITATION', id: `area-capture-refresh-failed-${storedIdentity}`, severity: 'CAUTION', title: 'Saved; view could not refresh',
      body: 'This answer was saved to the home record. The summary you were viewing could not refresh automatically -- ask "How complete is my home record?" to see the current state.',
    });
  }
  return { result, artifactType: 'PROPERTY_CONTEXT', artifactId: 'captures' in stored ? `area-batch-${stored.scope.toLowerCase()}` : stored.requirementId, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('property-context.area-capture', confirmPropertyAreaCapture);

registerConfirmCapabilityHandler('document-promotion.confirm', confirmDocumentPromotionConfirm);

registerConfirmCapabilityHandler('home-operations.update', confirmOperationalWorkUpdate);

registerConfirmCapabilityHandler('household.invitation', confirmHouseholdInvitation);

export async function editInventoryItemCorrectConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
): Promise<AskExecutionResponse> {
  const existing = InventoryItemCorrectionInputSchema.safeParse(parameters.inventoryCorrection);
  if (!existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const invalidEdit = await inventoryFieldValueError(execution.propertyId!, existing.data.field, input.edits.value);
  if (invalidEdit) throw Object.assign(new Error(invalidEdit), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const valueEdit = inventoryFieldNormalized(existing.data.field, input.edits.value);
  const item = await prisma.inventoryItem.findFirst({ where: { id: existing.data.itemId, propertyId: execution.propertyId! } });
  if (!item) throw Object.assign(new Error('The selected inventory item is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const combinedBlocker = await inventoryCorrectionBlocker(execution.propertyId!, item, existing.data.field, valueEdit);
  if (combinedBlocker) throw Object.assign(new Error(combinedBlocker), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const isPrecisionDate = existing.data.field === 'installedOn' || existing.data.field === 'purchasedOn';
  const updatedInput = InventoryItemCorrectionInputSchema.parse({ ...existing.data, value: valueEdit, ...(isPrecisionDate ? { datePrecision: 'EXACT_DATE', dateRangeEnd: undefined } : {}) });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const dynamicOptions = existing.data.field === INVENTORY_ROOM_LINK_FIELD ? await inventoryRoomLinkOptions(execution.propertyId!) : undefined;
  const newConfirmation = inventoryCorrectionConfirmation(item, existing.data.field, inventoryFieldCurrent(item, existing.data.field), valueEdit, nextVersion, expiresAt, dynamicOptions);
  const reviewBlock = { type: 'SUMMARY' as const, id: 'inventory-correct-review', title: `Review this ${INVENTORY_CORRECTION_FIELDS[existing.data.field].label} correction`, body: 'Nothing has changed yet. Enter the corrected value, then confirm.', tone: 'DEFAULT' as const, actions: [] };
  // Same version-AND-status guarded optimistic write as the maintenance edit
  // path: a claimed/completed/expired execution matches nothing.
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, inventoryCorrection: updatedInput, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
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

export async function editHomeEventCorrectConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
): Promise<AskExecutionResponse> {
  const existing = HomeEventCorrectionInputSchema.safeParse(parameters.homeEventCorrection);
  if (!existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const invalidEdit = await homeEventCorrectionValueError(execution.propertyId!, existing.data.field, input.edits.value);
  if (invalidEdit) throw Object.assign(new Error(invalidEdit), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const event = await prisma.homeEvent.findFirst({ where: { id: existing.data.eventId, propertyId: execution.propertyId!, isCurrent: true, deletedAt: null }, select: { id: true, title: true, occurredAt: true, summary: true, amount: true, type: true, importance: true, roomId: true, inventoryItemId: true } });
  if (!event) throw Object.assign(new Error('The selected timeline event is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const cleaned = correctionNormalized(HOME_EVENT_CORRECTION_FIELDS[existing.data.field], input.edits.value);
  const updatedInput = HomeEventCorrectionInputSchema.parse({ ...existing.data, value: cleaned });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const current = homeEventFieldCurrent(event, existing.data.field);
  const dynamicOptions = HOME_EVENT_LINK_FIELDS.has(existing.data.field) ? await homeEventLinkOptions(execution.propertyId!, existing.data.field as 'roomId' | 'inventoryItemId') : undefined;
  const newConfirmation = homeEventCorrectionConfirmation(event, existing.data.field, current, cleaned, nextVersion, expiresAt, dynamicOptions);
  const reviewBlock = { type: 'SUMMARY' as const, id: 'home-event-correct-review', title: `Review this ${HOME_EVENT_CORRECTION_FIELDS[existing.data.field].label} correction`, body: 'Nothing has changed yet. Edit the corrected value, then confirm.', tone: 'DEFAULT' as const, actions: [] };
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, homeEventCorrection: updatedInput, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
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

export async function editHomeEventVisibilityConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
  userId: string,
): Promise<AskExecutionResponse> {
  const existing = HomeEventVisibilityInputSchema.safeParse(parameters.homeEventVisibility);
  if (!existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const event = await prisma.homeEvent.findFirst({ where: { id: existing.data.eventId, propertyId: execution.propertyId!, isCurrent: true, deletedAt: null }, select: { id: true, title: true, visibility: true, createdById: true } });
  if (!event) throw Object.assign(new Error('The selected timeline event is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const proposed = HomeEventVisibilityInputSchema.shape.value.safeParse(input.edits.value);
  if (!proposed.success || proposed.data === null) throw Object.assign(new Error('Choose Private, Household, or Resale pack.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const blocker = homeEventVisibilityBlocker(userId, event.createdById, event.visibility, proposed.data);
  if (blocker) throw Object.assign(new Error(blocker), { code: 'ASK_PERMISSION_REQUIRED' });
  const updatedInput = HomeEventVisibilityInputSchema.parse({ ...existing.data, value: proposed.data });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const newConfirmation = homeEventVisibilityConfirmation(event, event.visibility, proposed.data, nextVersion, expiresAt);
  const reviewBlock = { type: 'SUMMARY' as const, id: 'home-event-visibility-review', title: `Review who can see ${event.title}`, body: 'Nothing has changed yet. Choose the visibility, then confirm.', tone: 'DEFAULT' as const, actions: [] };
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, homeEventVisibility: updatedInput, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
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

export async function editRoomRenameConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
): Promise<AskExecutionResponse> {
  const existing = RoomRenameInputSchema.safeParse(parameters.roomRename);
  if (!existing.success) throw Object.assign(new Error('Editing is not available for this proposal.'), { code: 'ASK_EDIT_NOT_SUPPORTED' });
  const { field } = existing.data;
  const meta = ROOM_CORRECTION_FIELDS[field];
  const room = await prisma.inventoryRoom.findFirst({ where: { id: existing.data.roomId, propertyId: execution.propertyId! }, select: { id: true, name: true, type: true, floorLevel: true } });
  if (!room) throw Object.assign(new Error('The selected room is no longer available.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const invalid = await roomCorrectionValueError(execution.propertyId!, room.id, field, input.edits.value);
  if (invalid) throw Object.assign(new Error(invalid), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
  const cleaned = roomCorrectionNormalized(field, input.edits.value);
  const updatedInput = RoomRenameInputSchema.parse({ ...existing.data, value: cleaned });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const newConfirmation = roomRenameConfirmation(room, field, roomFieldCurrent(room, field), cleaned, nextVersion, expiresAt);
  const reviewBlock = { type: 'SUMMARY' as const, id: 'room-rename-review', title: field === 'name' ? `Review renaming ${room.name}` : `Review the ${meta.label} of ${room.name}`, body: `Nothing has changed yet. ${field === 'name' ? 'Enter the new name' : 'Choose the corrected value'}, then confirm.`, tone: 'DEFAULT' as const, actions: [] };
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, roomRename: updatedInput, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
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
