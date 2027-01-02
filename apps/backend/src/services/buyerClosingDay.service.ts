import type { HouseholdRole } from '@prisma/client';
import { assertBuyerPlanWritable, lockBuyerPlan } from './buyerPlanWriteAccess';
import { Prisma, type BuyerClosingDayWorkspace } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';
import {
  BUYER_ACTION_KEYS,
  BUYER_MILESTONE_KEYS,
  type BuyerClosingDayConfirmInput,
  type BuyerClosingDayUpdateInput,
} from '../productFramework/buyerAcquisition.contract';
import { BUYER_STAGES_BEFORE_CLOSE } from '../productFramework/buyerJourneyLifecycle.contract';
import { HomeBuyerTaskService } from './HomeBuyerTask.service';
import { BuyerAcquisitionService } from './buyerAcquisition.service';
import { resolvePropertyAccess, ROLE_RANK } from './propertyAccess.service';
import { assertPropertyDocumentsExist, resolvePropertyDocuments, toWorkflowDocumentSummary } from './propertyDocuments/propertyDocumentInventory.service';
import { linkRecordToEntityInTransaction } from './homeRecords.service';

async function assertAccess(userId: string, propertyId: string, minimum: 'VIEWER' | 'CONTRIBUTOR' = 'CONTRIBUTOR') {
  const access = await resolvePropertyAccess(userId, propertyId);
  if (!access || ROLE_RANK[access.role] < ROLE_RANK[minimum]) {
    throw new APIError('Property not found or access denied.', 404, 'PROPERTY_NOT_FOUND');
  }
  if (minimum !== 'VIEWER') await assertBuyerPlanWritable(propertyId);
  return access.role;
}

const inactiveStatuses: Array<'COMPLETED' | 'NOT_NEEDED' | 'CANCELLED'> = ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'];
const itemStatuses = ['keysStatus', 'remotesStatus', 'accessCodesStatus', 'mailboxAccessStatus', 'warrantiesManualsStatus'] as const;

export function serializeClosingWorkspace(workspace: BuyerClosingDayWorkspace | null, role: HouseholdRole) {
  if (!workspace) return null;
  return {
    ...workspace,
    ...(role !== 'OWNER' && { requiredDocuments: [], preparationNotes: null, confirmationNotes: null }),
    ...(role === 'VIEWER' && { attendees: [], questions: [], professionalClosingConfirmedByUserId: null, lastUpdatedByUserId: null }),
    professionalClosingConfirmedAt: workspace.professionalClosingConfirmedAt?.toISOString() ?? null,
    closeEffectiveAt: workspace.closeEffectiveAt?.toISOString() ?? null,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString(),
  };
}

export class BuyerClosingDayService {
  static async get(userId: string, propertyId: string) {
    const role = await assertAccess(userId, propertyId, 'VIEWER');
    const checklist = role === 'VIEWER'
      ? await HomeBuyerTaskService.getChecklist(userId, propertyId)
      : await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    const [workspace, title, fundsTask, blockers] = await Promise.all([
      prisma.buyerClosingDayWorkspace.findUnique({ where: { propertyId } }),
      prisma.buyerTitleEscrowWorkspace.findUnique({
        where: { propertyId },
        include: { issues: { where: { blocking: true, status: { notIn: ['RESOLVED', 'WAIVED'] } }, orderBy: { createdAt: 'asc' } } },
      }),
      prisma.homeBuyerTask.findUnique({
        where: { checklistId_actionKey: { checklistId: checklist.id, actionKey: BUYER_ACTION_KEYS.FUNDS_READINESS_CONFIRM } },
        select: { id: true, status: true, statusReason: true },
      }),
      prisma.homeBuyerTask.findMany({
        where: {
          checklistId: checklist.id,
          actionKey: { not: BUYER_ACTION_KEYS.CLOSING_DAY_CONFIRM },
          status: { notIn: inactiveStatuses },
          OR: [{ status: 'BLOCKED' }, { blocking: true }],
        },
        select: { id: true, actionKey: true, title: true, status: true, statusReason: true, checklistSection: true },
        orderBy: [{ dueAt: 'asc' }, { sortOrder: 'asc' }],
      }),
    ]);
    const contact = title?.responsibleContactId
      ? await prisma.buyerJourneyContact.findFirst({
        where: { id: title.responsibleContactId, checklistId: checklist.id },
        select: { id: true, role: true, name: true, company: true, phone: true, email: true },
      })
      : null;
    // The signed closing record is a Home Record id (Documents slice S5b-2), resolved with the caller's role.
    const signedDocument = workspace?.signedClosingDocumentId
      ? (await resolvePropertyDocuments({ propertyId, role, ids: [workspace.signedClosingDocumentId] }))
        .map(toWorkflowDocumentSummary)[0] ?? null
      : null;
    return {
      canEditPrivateFields: role === 'OWNER',
      workspace: serializeClosingWorkspace(workspace, role),
      appointment: title ? {
        scheduledAt: title.closingAppointmentAt?.toISOString() ?? null,
        format: title.closingAppointmentFormat,
        location: title.closingLocation,
        possessionAt: title.possessionAt?.toISOString() ?? null,
        trustedContact: contact,
      } : null,
      titleBlockingIssues: (title?.issues ?? []).map((issue) => ({ id: issue.id, title: issue.title, status: issue.status, notes: role === 'OWNER' ? issue.notes : null })),
      fundsReadiness: fundsTask && role !== 'OWNER' ? { ...fundsTask, statusReason: null } : fundsTask ?? null,
      blockers: role === 'OWNER' ? blockers : blockers.map(row => ({ ...row, statusReason: null })),
      signedDocument,
      lifecycle: {
        stage: checklist.stage,
        targetCloseDate: checklist.targetCloseDate?.toISOString() ?? null,
        ownershipStartedAt: checklist.ownershipStartedAt?.toISOString() ?? null,
      },
      disclaimer: 'Closing Day records buyer preparation and an explicit report that the professional closing is complete. ContractToCozy does not interpret documents, determine legal effect, direct whether to close, or store identity secrets or full wire credentials.',
    };
  }

  static async update(userId: string, propertyId: string, input: BuyerClosingDayUpdateInput) {
    const role = await assertAccess(userId, propertyId);
    const checklist = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    if (role !== 'OWNER' && (input.requiredDocuments !== undefined || input.preparationNotes !== undefined)) {
      throw new APIError('Only the owner can edit private closing details.', 403, 'BUYER_PRIVATE_FIELDS');
    }
    await assertPropertyDocumentsExist(
      { propertyId, role, ids: [input.signedClosingDocumentId] },
      () => new APIError('Signed closing document not found for this property.', 404, 'CLOSING_DAY_DOCUMENT_NOT_FOUND'),
    );
    await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const workspace = await tx.buyerClosingDayWorkspace.upsert({
        where: { propertyId },
        create: { checklistId: checklist.id, propertyId, ...input, lastUpdatedByUserId: userId },
        update: { ...input, lastUpdatedByUserId: userId },
      });
      await this.reconcile(tx, checklist.id, workspace, userId);
    });
    return this.get(userId, propertyId);
  }

  static async confirmProfessionalClose(userId: string, propertyId: string, input: BuyerClosingDayConfirmInput) {
    const role = await assertAccess(userId, propertyId);
    const checklist = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    const [workspace, title] = await Promise.all([
      prisma.buyerClosingDayWorkspace.findUnique({ where: { propertyId } }),
      prisma.buyerTitleEscrowWorkspace.findUnique({ where: { propertyId } }),
    ]);
    if (!workspace) throw new APIError('Complete the Closing Day checklist before confirming close.', 409, 'CLOSING_DAY_PREPARATION_REQUIRED');
    if (workspace.professionalClosingConfirmedAt) return this.get(userId, propertyId);
    const missing = [
      ['identificationReady', workspace.identificationReady],
      ['requiredDocumentsReady', workspace.requiredDocumentsReady],
      ['fundsReadinessReviewed', workspace.fundsReadinessReviewed],
      ['blockersReviewed', workspace.blockersReviewed],
      ['questionsResolved', workspace.questionsResolved],
      ['signingCompleted', workspace.signingCompleted],
      ['copiesReceived', workspace.copiesReceived],
      ['signedClosingDocumentId', Boolean(workspace.signedClosingDocumentId)],
      ['possessionConfirmed', workspace.possessionConfirmed],
      ...itemStatuses.map((field) => [field, workspace[field] !== 'UNKNOWN'] as const),
    ].filter(([, complete]) => !complete).map(([field]) => field);
    if (missing.length) throw new APIError(`Complete required Closing Day confirmations: ${missing.join(', ')}.`, 409, 'CLOSING_DAY_INCOMPLETE');
    // The signed closing record is a Home Record id (Documents slice S5b-2), resolved with the caller's role.
    const [signedDocuments, trustedContact] = await Promise.all([
      workspace.signedClosingDocumentId
        ? resolvePropertyDocuments({ propertyId, role, ids: [workspace.signedClosingDocumentId] })
        : [],
      title?.responsibleContactId
        ? prisma.buyerJourneyContact.findFirst({ where: { id: title.responsibleContactId, checklistId: checklist.id }, select: { id: true } })
        : null,
    ]);
    if (!signedDocuments.length) throw new APIError('Attach a current signed closing record before confirming close.', 409, 'CLOSING_DAY_SIGNED_RECORD_REQUIRED');
    if (!title?.closingAppointmentAt || title.closingAppointmentFormat === 'UNKNOWN' || !trustedContact) {
      throw new APIError('Confirm the appointment time, method, and trusted title/escrow contact before recording close.', 409, 'CLOSING_DAY_APPOINTMENT_INCOMPLETE');
    }
    if (!(BUYER_STAGES_BEFORE_CLOSE as readonly string[]).includes(checklist.stage)) {
      throw new APIError('This purchase can no longer be recorded as closed.', 409, 'BUYER_CLOSE_TRANSITION_UNAVAILABLE');
    }
    const closedAt = new Date(input.closedAt);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const confirmed = await tx.buyerClosingDayWorkspace.update({
        where: { id: workspace.id },
        data: {
          professionalClosingConfirmedAt: now,
          professionalClosingConfirmedByUserId: userId,
          closeEffectiveAt: closedAt,
          confirmationNotes: input.confirmationNotes,
          lastUpdatedByUserId: userId,
        },
      });
      await BuyerAcquisitionService.applyConfirmedClose(tx, propertyId, checklist.id, closedAt, now);
      await this.reconcile(tx, checklist.id, confirmed, userId);
      const homeRecordEvent = await tx.homeEvent.upsert({
        where: {
          propertyId_idempotencyKey: {
            propertyId,
            idempotencyKey: `buyer-journey-completed:${checklist.id}`,
          },
        },
        create: {
          propertyId,
          createdById: userId,
          type: 'MILESTONE',
          subtype: 'BUYER_JOURNEY_COMPLETED',
          importance: 'HIGHLIGHT',
          occurredAt: closedAt,
          title: 'Home purchase completed',
          summary: 'The buyer explicitly recorded that the professional closing process was complete. Transaction records and accepted work remain attached to this home.',
          idempotencyKey: `buyer-journey-completed:${checklist.id}`,
          sourceBadge: 'USER_REPORTED',
          observationKind: 'USER_REPORTED',
          verificationStatus: 'HOMEOWNER_CONFIRMED',
          sourceType: 'DOMAIN_ENTITY',
          sourceEntityType: 'BUYER_CLOSING_DAY_WORKSPACE',
          sourceEntityId: confirmed.id,
          sourceAsOf: now,
          confirmedAt: now,
          confirmedByUserId: userId,
          meta: {
            buyerChecklistId: checklist.id,
            closingDayWorkspaceId: confirmed.id,
            signedClosingDocumentId: confirmed.signedClosingDocumentId,
            provenanceNote: 'User-confirmed professional close; ContractToCozy did not determine legal effect.',
          },
        },
        update: {},
      });
      await tx.homeEventEvidence.upsert({
        where: {
          eventId_evidenceKey: {
            eventId: homeRecordEvent.id,
            evidenceKey: `buyer-close-confirmation:${confirmed.id}`,
          },
        },
        create: {
          eventId: homeRecordEvent.id,
          evidenceType: 'DOMAIN_RECORD',
          evidenceKey: `buyer-close-confirmation:${confirmed.id}`,
          sourceEntityType: 'BUYER_CLOSING_DAY_WORKSPACE',
          sourceEntityId: confirmed.id,
          observedAt: closedAt,
          note: 'Buyer explicitly confirmed completion of the professional closing process.',
          addedByUserId: userId,
        },
        update: {},
      });
      if (confirmed.signedClosingDocumentId) {
        // The signed closing record is a Home Record id (Documents slice S5b-2); HomeEventEvidence/HomeEventDocument
        // still FK to the legacy Document table (their other writer, project proof uploads, isn't converted yet — S5e),
        // so this links through the canonical PropertyRecordLink mechanism instead of those two columns, matching how
        // Home Records evidence already surfaces on a Timeline event (Slice 6: getHomeEvent/listHomeEvents + TimelineClient's
        // "Home Records evidence" field), rather than writing a Home Record id into a still-legacy-Document-typed column.
        await linkRecordToEntityInTransaction(tx, {
          propertyId,
          recordId: confirmed.signedClosingDocumentId,
          entityType: 'HOME_EVENT',
          entityId: homeRecordEvent.id,
          purpose: 'EVIDENCE',
          userId,
          label: 'Signed closing record',
        });
      }
    });
    return this.get(userId, propertyId);
  }

  private static async reconcile(
    tx: Prisma.TransactionClient,
    checklistId: string,
    workspace: BuyerClosingDayWorkspace,
    userId: string,
  ) {
    const [title, blockers] = await Promise.all([
      tx.buyerTitleEscrowWorkspace.findUnique({ where: { checklistId } }),
      tx.homeBuyerTask.count({
        where: { checklistId, actionKey: { not: BUYER_ACTION_KEYS.CLOSING_DAY_CONFIRM }, status: { notIn: inactiveStatuses }, OR: [{ status: 'BLOCKED' }, { blocking: true }] },
      }),
    ]);
    const confirmed = Boolean(workspace.professionalClosingConfirmedAt);
    const hasProgress = workspace.identificationReady || workspace.requiredDocuments.length > 0 || workspace.attendees.length > 0;
    const status = confirmed ? 'COMPLETED' : hasProgress ? 'IN_PROGRESS' : 'PENDING';
    const evidence = confirmed ? {
      workspaceId: workspace.id,
      signedClosingDocumentId: workspace.signedClosingDocumentId,
      professionalClosingConfirmedAt: workspace.professionalClosingConfirmedAt?.toISOString(),
      closeEffectiveAt: workspace.closeEffectiveAt?.toISOString(),
      disclaimer: 'Buyer explicitly reported professional closing completion; no legal-effect, signing, funds, or title certification.',
    } : Prisma.JsonNull;
    await tx.homeBuyerTask.upsert({
      where: { checklistId_actionKey: { checklistId, actionKey: BUYER_ACTION_KEYS.CLOSING_DAY_CONFIRM } },
      create: { checklistId, actionKey: BUYER_ACTION_KEYS.CLOSING_DAY_CONFIRM, templateKey: BUYER_ACTION_KEYS.CLOSING_DAY_CONFIRM, title: 'Prepare for and confirm the professional closing', description: 'Confirm appointment, identification, documents, funds readiness, blockers, signed copies, access items, possession, and explicit professional-close completion.', phase: 'CLOSING_PREP', priority: 'NOW', taskType: 'MILESTONE_SUPPORT', checklistSection: 'CLOSING_DAY', evidenceRequirement: 'REQUIRED', applicability: 'APPLICABLE', required: true, blocking: true, sourceType: 'SYSTEM', sortOrder: 69, status, statusReason: confirmed ? 'The buyer explicitly recorded that the professional closing is complete.' : blockers ? `${blockers} recorded blocking item(s) must be reviewed with the responsible professional.` : 'Complete the Closing Day checklist and explicitly confirm professional close.', dueAt: title?.closingAppointmentAt, completedAt: workspace.professionalClosingConfirmedAt, completedByUserId: confirmed ? userId : null, completionMethod: confirmed ? 'USER_ATTESTATION' : null, completionDocumentId: confirmed ? workspace.signedClosingDocumentId : null, completionEvidenceJson: evidence },
      update: { applicability: 'APPLICABLE', status, statusReason: confirmed ? 'The buyer explicitly recorded that the professional closing is complete.' : blockers ? `${blockers} recorded blocking item(s) must be reviewed with the responsible professional.` : 'Complete the Closing Day checklist and explicitly confirm professional close.', dueAt: title?.closingAppointmentAt, completedAt: workspace.professionalClosingConfirmedAt, completedByUserId: confirmed ? userId : null, completionMethod: confirmed ? 'USER_ATTESTATION' : null, completionDocumentId: confirmed ? workspace.signedClosingDocumentId : null, completionEvidenceJson: evidence },
    });
    await tx.buyerJourneyMilestone.upsert({
      where: { checklistId_milestoneKey: { checklistId, milestoneKey: BUYER_MILESTONE_KEYS.CLOSING } },
      create: { checklistId, milestoneKey: BUYER_MILESTONE_KEYS.CLOSING, type: 'CLOSING', status: confirmed ? 'COMPLETED' : hasProgress ? 'IN_PROGRESS' : 'NOT_STARTED', dueAt: title?.closingAppointmentAt, completedAt: workspace.professionalClosingConfirmedAt, sourceType: 'BUYER_CLOSING_DAY_WORKSPACE', sourceEntityId: workspace.id, sourceDocumentId: confirmed ? workspace.signedClosingDocumentId : null, confidence: 1, notes: confirmed ? 'Buyer explicitly reported that the professional closing process is complete.' : workspace.preparationNotes },
      update: { status: confirmed ? 'COMPLETED' : hasProgress ? 'IN_PROGRESS' : 'NOT_STARTED', dueAt: title?.closingAppointmentAt, completedAt: workspace.professionalClosingConfirmedAt, sourceType: 'BUYER_CLOSING_DAY_WORKSPACE', sourceEntityId: workspace.id, sourceDocumentId: confirmed ? workspace.signedClosingDocumentId : null, confidence: 1, notes: confirmed ? 'Buyer explicitly reported that the professional closing process is complete.' : workspace.preparationNotes },
    });
  }
}
