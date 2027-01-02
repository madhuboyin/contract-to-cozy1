import { findingFor, readsFindingText } from './inspectionFindingVisibility';
import { assertBuyerPlanWritable, lockBuyerPlan } from './buyerPlanWriteAccess';
import {
  BuyerFindingDisposition,
  BuyerPlanPhase,
  BuyerPlanPriority,
  DocumentVerificationStatus,
  InspectionFindingSeverity,
  Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';
import { resolvePropertyAccess, ROLE_RANK } from './propertyAccess.service';
import { HomeBuyerTaskService } from './HomeBuyerTask.service';
import { guidanceJourneyService } from './guidanceEngine/guidanceJourney.service';
import {
  BUYER_STAGES_BEFORE_CLOSE,
  assertBuyerJourneyStageTransition,
  assertBuyerJourneyStatusTransition,
} from '../productFramework/buyerJourneyLifecycle.contract';
import {
  BUYER_ACTION_KEYS,
  BUYER_MILESTONE_KEYS,
  type BuyerInspectionPlanInput,
  type BuyerJourneyCancelInput,
  type BuyerJourneyPauseInput,
  type BuyerJourneyResumeInput,
  type BuyerPurchaseFinancingInput,
} from '../productFramework/buyerAcquisition.contract';
import { getPropertyContext } from '../modules/propertyContext';
import { composeBuyerInspectionModules } from './buyerInspectionModuleComposition.service';
import { inspectionFindingSourceAdapter } from '../modules/homeOperations/adapters/inspectionFinding.adapter';
import { resolveAndUpsertWorkItem } from '../modules/homeOperations/application/resolveWorkItem.usecase';
import { transitionWorkItem } from '../modules/homeOperations/application/transitionWorkItem.usecase';
import { assertPropertyDocumentsExist, countPropertyDocuments, listPropertyDocuments, resolvePropertyDocuments, toWorkflowDocumentSummary } from './propertyDocuments/propertyDocumentInventory.service';
import { homeRecordsService } from './homeRecords.service';
import { GUIDANCE_CONTEXT_KEYS } from './guidanceEngine/guidanceContextKeys';

const DAY_MS = 86_400_000;

const PURCHASE_FINANCING_TASKS = [
  {
    actionKey: BUYER_ACTION_KEYS.LOAN_APPLICATION,
    title: 'Track the purchase loan application',
    description: 'Record application submission and lender-requested documents without treating platform status as lender approval.',
    taskType: 'ACTION',
    anchorOffsetDays: -25,
  },
  {
    actionKey: BUYER_ACTION_KEYS.LOAN_ESTIMATES,
    title: 'Compare current official Loan Estimates',
    description: 'Compare confirmed offer terms and record the buyer’s selected lender or intent to proceed as a buyer decision.',
    taskType: 'DOCUMENT',
    anchorOffsetDays: -20,
  },
  {
    actionKey: BUYER_ACTION_KEYS.APPRAISAL_TRACKING,
    title: 'Track lender appraisal and conditions',
    description: 'Record appraisal timing and user-reported conditions without presenting platform valuation as the lender appraisal.',
    taskType: 'MILESTONE_SUPPORT',
    anchorOffsetDays: -14,
  },
] as const;

function severityPriority(severity: InspectionFindingSeverity): BuyerPlanPriority {
  if (severity === 'SAFETY') return 'NOW';
  if (severity === 'MAJOR') return 'SOON';
  if (severity === 'MINOR') return 'PLAN';
  return 'CONSIDER';
}

function guidanceSeverity(severity: InspectionFindingSeverity) {
  if (severity === 'SAFETY') return 'CRITICAL' as const;
  if (severity === 'MAJOR') return 'HIGH' as const;
  if (severity === 'MINOR') return 'MEDIUM' as const;
  return 'LOW' as const;
}

function maintenancePriority(priority: BuyerPlanPriority) {
  if (priority === 'NOW') return 'URGENT' as const;
  if (priority === 'SOON') return 'HIGH' as const;
  if (priority === 'PLAN') return 'MEDIUM' as const;
  return 'LOW' as const;
}

function taskAnchor(phase: BuyerPlanPhase, plan: {
  planStartDate: Date;
  targetCloseDate: Date | null;
  ownershipStartedAt: Date | null;
}) {
  if (['OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'].includes(phase)) {
    return plan.targetCloseDate ?? plan.planStartDate;
  }
  return plan.ownershipStartedAt ?? plan.targetCloseDate ?? plan.planStartDate;
}

export class BuyerAcquisitionService {
  private static async assertAccess(userId: string, propertyId: string, minimum: 'VIEWER' | 'CONTRIBUTOR' | 'OWNER' = 'CONTRIBUTOR') {
    const access = await resolvePropertyAccess(userId, propertyId);
    if (!access || ROLE_RANK[access.role] < ROLE_RANK[minimum]) {
      throw new APIError('Property not found or access denied.', 404, 'PROPERTY_NOT_FOUND');
    }
    return access;
  }

  private static async ensureClosingRepairHandoff(
    tx: Prisma.TransactionClient,
    propertyId: string,
    checklistId: string,
    now: Date,
  ) {
    const tasks = await tx.homeBuyerTask.findMany({
      where: {
        checklistId,
        phase: 'FIRST_30_DAYS',
        status: { in: ['PENDING', 'IN_PROGRESS', 'BLOCKED'] },
        sourceEntityType: 'INSPECTION_FINDING',
        sourceEntityId: { not: null },
      },
    });
    for (const task of tasks) {
      const maintenanceId = await this.materializeHandoffTask(
        tx, propertyId, task, now, 'BUYER_CLOSING_REPAIR_HANDOFF', 'BUYER_CLOSING_REPAIR_HANDOFF',
      );
      await tx.homeBuyerTask.update({
        where: { id: task.id },
        data: { handedOffMaintenanceTaskId: maintenanceId },
      });
      if (maintenanceId) {
        await tx.inspectionFinding.updateMany({
          where: { id: task.sourceEntityId as string, propertyId },
          data: { buyerMaintenanceTaskId: maintenanceId },
        });
      }
    }
  }

  static async applyConfirmedClose(
    tx: Prisma.TransactionClient,
    propertyId: string,
    checklistId: string,
    closedAt: Date,
    now = new Date(),
  ) {
    const claimed = await tx.homeBuyerChecklist.updateMany({
      where: {
        id: checklistId,
        status: 'ACTIVE',
        // Nothing else moves a purchase through its stages, so a completed closing is taken from any stage before it (FRD 1.705).
        stage: { in: [...BUYER_STAGES_BEFORE_CLOSE] },
        cancelledAt: null,
        ownershipStartedAt: null,
      },
      data: { stage: 'CLOSED', ownershipStartedAt: closedAt, lastStageChangedAt: now },
    });
    if (claimed.count !== 1) {
      throw new APIError('This purchase can no longer be recorded as closed.', 409, 'BUYER_CLOSE_TRANSITION_UNAVAILABLE');
    }
    const checklist = await tx.homeBuyerChecklist.findUniqueOrThrow({ where: { id: checklistId } });
    const tasks = await tx.homeBuyerTask.findMany({
      where: {
        checklistId,
        anchorOffsetDays: { not: null },
        status: { notIn: ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'] },
        userEditedAt: null,
      },
      select: { id: true, phase: true, anchorOffsetDays: true },
    });
    for (const task of tasks) {
      const anchor = taskAnchor(task.phase, checklist);
      await tx.homeBuyerTask.update({
        where: { id: task.id },
        data: { dueAt: new Date(anchor.getTime() + (task.anchorOffsetDays ?? 0) * DAY_MS) },
      });
    }
    await this.ensureClosingRepairHandoff(tx, propertyId, checklistId, now);
    await tx.propertyOnboarding.updateMany({
      where: { propertyId, entryPath: 'EXISTING_HOME_PURCHASE' },
      data: { ownershipState: 'RECENT_OWNER' },
    });
    return checklist;
  }

  private static async materializeHandoffTask(
    tx: Prisma.TransactionClient,
    propertyId: string,
    task: {
      id: string;
      actionKey: string;
      title: string;
      description: string | null;
      status: import('@prisma/client').HomeBuyerTaskStatus;
      phase: BuyerPlanPhase;
      priority: BuyerPlanPriority;
      serviceCategory: import('@prisma/client').ServiceCategory | null;
      dueAt: Date | null;
      estimatedCostCents: number | null;
      assignedToUserId: string | null;
      sourceEntityType: string | null;
      sourceEntityId: string | null;
      guidanceJourneyId: string | null;
      canonicalWorkItemId: string | null;
    },
    now: Date,
    assetType: string,
    sourceType: string,
  ): Promise<string | null> {
    if (task.canonicalWorkItemId) {
      const executions = await tx.operationalWorkExecution.findMany({
        where: { workItemId: task.canonicalWorkItemId },
        orderBy: { createdAt: 'asc' },
      });
      const existingMaintenance = executions.find((execution) => execution.executionType === 'MAINTENANCE_TASK');
      if (existingMaintenance) return existingMaintenance.executionEntityId;
      // A project or guidance journey already carries this finding-resolution
      // obligation. Do not create a parallel maintenance item at handoff.
      if (executions.some((execution) => ['PROJECT', 'GUIDANCE'].includes(execution.executionType))) return null;
    }

    const actionKey = `buyer-handoff:${task.actionKey}`;
    const maintenance = await tx.propertyMaintenanceTask.upsert({
      where: { propertyId_actionKey: { propertyId, actionKey } },
      create: {
        propertyId,
        title: task.title,
        description: task.description,
        status: task.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'PENDING',
        source: 'ACTION_CENTER',
        actionKey,
        assetType,
        category: task.phase,
        priority: maintenancePriority(task.priority),
        serviceCategory: task.serviceCategory,
        nextDueDate: task.dueAt ?? now,
        estimatedCost: task.estimatedCostCents == null ? null : task.estimatedCostCents / 100,
        assignedToUserId: task.assignedToUserId,
        completionMetadata: {
          sourceType,
          buyerTaskId: task.id,
          sourceEntityType: task.sourceEntityType,
          sourceEntityId: task.sourceEntityId,
          guidanceJourneyId: task.guidanceJourneyId,
          canonicalWorkItemId: task.canonicalWorkItemId,
        },
      },
      update: {},
    });
    if (task.canonicalWorkItemId) {
      await tx.operationalWorkExecution.upsert({
        where: {
          workItemId_executionType_executionEntityId: {
            workItemId: task.canonicalWorkItemId,
            executionType: 'MAINTENANCE_TASK',
            executionEntityId: maintenance.id,
          },
        },
        create: {
          workItemId: task.canonicalWorkItemId,
          executionType: 'MAINTENANCE_TASK',
          executionEntityId: maintenance.id,
          role: 'PRIMARY',
          responsibleParty: 'HOUSEHOLD',
        },
        update: { role: 'PRIMARY' },
      });
    }
    return maintenance.id;
  }

  static async updateLifecycle(userId: string, propertyId: string, input: {
    targetCloseDate?: string | null;
    moveInDate?: string | null;
    ownershipStartedAt?: string | null;
    stage?: import('@prisma/client').BuyerJourneyStage;
  }) {
    await this.assertAccess(userId, propertyId);
    await assertBuyerPlanWritable(propertyId);
    const plan = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    const targetCloseDate = input.targetCloseDate === undefined
      ? plan.targetCloseDate
      : input.targetCloseDate ? new Date(input.targetCloseDate) : null;
    const ownershipStartedAt = input.ownershipStartedAt === undefined
      ? plan.ownershipStartedAt
      : input.ownershipStartedAt ? new Date(input.ownershipStartedAt) : null;
    const moveInDate = input.moveInDate === undefined
      ? plan.moveInDate
      : input.moveInDate ? new Date(input.moveInDate) : null;
    const stage = input.stage ?? plan.stage;
    if (input.stage) assertBuyerJourneyStageTransition(plan.stage, input.stage);

    const updated = await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const checklist = await tx.homeBuyerChecklist.update({
        where: { id: plan.id },
        data: {
          targetCloseDate,
          moveInDate,
          ownershipStartedAt,
          stage,
          lastStageChangedAt: input.stage && input.stage !== plan.stage ? new Date() : undefined,
        },
      });

      const tasks = await tx.homeBuyerTask.findMany({
        where: {
          checklistId: plan.id,
          anchorOffsetDays: { not: null },
          status: { notIn: ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'] },
          userEditedAt: null,
        },
        select: { id: true, phase: true, anchorOffsetDays: true },
      });
      for (const task of tasks) {
        const anchor = taskAnchor(task.phase, checklist);
        await tx.homeBuyerTask.update({
          where: { id: task.id },
          data: { dueAt: new Date(anchor.getTime() + (task.anchorOffsetDays ?? 0) * DAY_MS) },
        });
      }

      if (['CLOSED', 'MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90', 'HANDED_OFF'].includes(stage)) {
        await this.ensureClosingRepairHandoff(tx, propertyId, plan.id, new Date());
      }

      const now = new Date();
      const ownershipState = ownershipStartedAt && ownershipStartedAt <= now
        ? 'RECENT_OWNER'
        : targetCloseDate ? 'UNDER_CONTRACT' : undefined;
      if (ownershipState) {
        await tx.propertyOnboarding.updateMany({
          where: { propertyId, entryPath: 'EXISTING_HOME_PURCHASE' },
          data: { ownershipState },
        });
      }
      return checklist;
    });

    return HomeBuyerTaskService.getOrCreateChecklist(userId, updated.propertyId);
  }

  static async cancelJourney(
    userId: string,
    propertyId: string,
    input: BuyerJourneyCancelInput,
  ) {
    await this.assertAccess(userId, propertyId, 'OWNER');
    const plan = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    if (!['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'].includes(plan.stage)) {
      throw new APIError('A purchase cannot be cancelled after ownership has started.', 409, 'BUYER_JOURNEY_ALREADY_CLOSED');
    }
    try {
      assertBuyerJourneyStatusTransition(plan.status, 'CANCELLED');
    } catch {
      throw new APIError('This purchase journey can no longer be cancelled.', 409, 'BUYER_CANCEL_TRANSITION_UNAVAILABLE');
    }

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const cancelled = await tx.homeBuyerChecklist.updateMany({
        where: {
          id: plan.id,
          status: { in: ['ACTIVE', 'PAUSED'] },
          stage: { in: ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'] },
          ownershipStartedAt: null,
          cancelledAt: null,
        },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancellationReason: input.reason,
          pausedAt: null,
        },
      });
      if (cancelled.count !== 1) {
        throw new APIError('This purchase journey changed before cancellation completed.', 409, 'BUYER_CANCEL_TRANSITION_CONFLICT');
      }
      await tx.homeBuyerTask.updateMany({
        where: {
          checklistId: plan.id,
          status: { in: ['PENDING', 'IN_PROGRESS', 'BLOCKED'] },
        },
        data: {
          status: 'CANCELLED',
          statusReason: `Purchase journey cancelled: ${input.reason}`,
        },
      });
      await tx.buyerJourneyMilestone.updateMany({
        where: {
          checklistId: plan.id,
          status: { in: ['NOT_STARTED', 'IN_PROGRESS'] },
        },
        data: { status: 'CANCELLED' },
      });
      await tx.propertyOnboarding.updateMany({
        where: { propertyId, entryPath: 'EXISTING_HOME_PURCHASE', ownershipState: 'UNDER_CONTRACT' },
        data: { ownershipState: 'SHOPPING' },
      });
    });

    return HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
  }

  static async pauseJourney(
    userId: string,
    propertyId: string,
    _input: BuyerJourneyPauseInput,
  ) {
    await this.assertAccess(userId, propertyId, 'OWNER');
    const plan = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    if (plan.status === 'PAUSED') return plan;
    if (!['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'].includes(plan.stage) || plan.ownershipStartedAt) {
      throw new APIError('A purchase journey cannot be paused after ownership has started.', 409, 'BUYER_PAUSE_AFTER_CLOSE');
    }
    try {
      assertBuyerJourneyStatusTransition(plan.status, 'PAUSED');
    } catch {
      throw new APIError('This purchase journey can no longer be paused.', 409, 'BUYER_PAUSE_TRANSITION_UNAVAILABLE');
    }

    const paused = await prisma.homeBuyerChecklist.updateMany({
      where: {
        id: plan.id,
        status: 'ACTIVE',
        stage: { in: ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'] },
        ownershipStartedAt: null,
        cancelledAt: null,
      },
      data: { status: 'PAUSED', pausedAt: new Date() },
    });
    if (paused.count !== 1) {
      throw new APIError('This purchase journey changed before it could be paused.', 409, 'BUYER_PAUSE_TRANSITION_CONFLICT');
    }
    return HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
  }

  static async resumeJourney(
    userId: string,
    propertyId: string,
    _input: BuyerJourneyResumeInput,
  ) {
    await this.assertAccess(userId, propertyId, 'OWNER');
    const plan = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    if (plan.status === 'ACTIVE') return plan;
    try {
      assertBuyerJourneyStatusTransition(plan.status, 'ACTIVE');
    } catch {
      throw new APIError('This purchase journey can no longer be resumed.', 409, 'BUYER_RESUME_TRANSITION_UNAVAILABLE');
    }

    const resumed = await prisma.homeBuyerChecklist.updateMany({
      where: {
        id: plan.id,
        status: 'PAUSED',
        stage: { in: ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'] },
        ownershipStartedAt: null,
        cancelledAt: null,
      },
      data: { status: 'ACTIVE', pausedAt: null },
    });
    if (resumed.count !== 1) {
      throw new APIError('This purchase journey changed before it could be resumed.', 409, 'BUYER_RESUME_TRANSITION_CONFLICT');
    }
    return HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
  }

  static async getPurchaseFinancingPlan(userId: string, propertyId: string) {
    await this.assertAccess(userId, propertyId, 'VIEWER');
    return prisma.buyerPurchaseFinancingPlan.findUnique({ where: { propertyId } });
  }

  static async updatePurchaseFinancingPlan(
    userId: string,
    propertyId: string,
    input: BuyerPurchaseFinancingInput,
  ) {
    await this.assertAccess(userId, propertyId);
    await assertBuyerPlanWritable(propertyId);
    const checklist = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    const financed = input.purchasePath === 'FINANCED';
    const now = new Date();
    const anchor = checklist.targetCloseDate ?? checklist.planStartDate;

    await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const savedPlan = await tx.buyerPurchaseFinancingPlan.upsert({
        where: { propertyId },
        create: {
          checklistId: checklist.id,
          propertyId,
          purchasePath: input.purchasePath,
          pathConfirmedAt: now,
          confirmedByUserId: userId,
        },
        update: {
          purchasePath: input.purchasePath,
          pathConfirmedAt: now,
          confirmedByUserId: userId,
          ...(financed ? {} : {
            selectedLoanOfferId: null,
            selectedLoanEstimateRevisionId: null,
            intentToProceedAt: null,
            lenderSelectionRecordedAt: null,
            lenderSelectionRecordedByUserId: null,
          }),
        },
      });

      const purchasePathTask = await tx.homeBuyerTask.findUnique({
        where: {
          checklistId_actionKey: {
            checklistId: checklist.id,
            actionKey: BUYER_ACTION_KEYS.PURCHASE_PATH_CONFIRM,
          },
        },
      });
      const purchasePathTaskData = {
        status: 'COMPLETED' as const,
        applicability: 'APPLICABLE' as const,
        completedAt: now,
        completedByUserId: userId,
        completionMethod: 'USER_ATTESTATION' as const,
        completionEvidenceJson: {
          purchaseFinancingPlanId: savedPlan.id,
          purchasePath: input.purchasePath,
          confirmedAt: now.toISOString(),
        },
        statusReason: input.purchasePath === 'CASH'
          ? 'Cash purchase confirmed; lender and appraisal tasks are not applicable.'
          : 'Purchase financing confirmed; lender and appraisal tasks are active.',
        sourceEntityType: 'BUYER_PURCHASE_FINANCING_PLAN',
        sourceEntityId: savedPlan.id,
      };
      if (purchasePathTask) {
        await tx.homeBuyerTask.update({ where: { id: purchasePathTask.id }, data: purchasePathTaskData });
      } else {
        await tx.homeBuyerTask.create({
          data: {
            checklistId: checklist.id,
            actionKey: BUYER_ACTION_KEYS.PURCHASE_PATH_CONFIRM,
            templateKey: BUYER_ACTION_KEYS.PURCHASE_PATH_CONFIRM,
            title: 'Confirm cash or purchase-financing path',
            description: 'Record whether this purchase is cash or financed before lender and appraisal work is composed.',
            phase: 'OFFER_CONTRACT',
            priority: 'NOW',
            taskType: 'DECISION',
            checklistSection: 'FINANCING_APPRAISAL',
            evidenceRequirement: 'NONE',
            required: true,
            blocking: false,
            assignedToUserId: userId,
            sourceType: 'SYSTEM',
            ...purchasePathTaskData,
          },
        });
      }

      for (const [index, taskDefinition] of PURCHASE_FINANCING_TASKS.entries()) {
        const existing = await tx.homeBuyerTask.findUnique({
          where: {
            checklistId_actionKey: {
              checklistId: checklist.id,
              actionKey: taskDefinition.actionKey,
            },
          },
        });
        const applicabilityData = {
          applicability: financed ? 'APPLICABLE' as const : 'NOT_APPLICABLE' as const,
          applicabilityReasonCodes: [financed ? 'PURCHASE_FINANCING_CONFIRMED' : 'CASH_PURCHASE_CONFIRMED'],
          applicabilityMissingFactKeys: [],
          applicabilityConflictedFactKeys: [],
          applicabilityEvaluatedAt: now,
          status: financed
            ? existing && !['NOT_NEEDED', 'CANCELLED'].includes(existing.status) ? existing.status : 'PENDING' as const
            : existing?.status === 'COMPLETED' ? 'COMPLETED' as const : 'NOT_NEEDED' as const,
          statusReason: financed
            ? 'Applies because purchase financing is confirmed.'
            : 'Not applicable because a cash purchase is confirmed.',
          sourceEntityType: 'BUYER_PURCHASE_FINANCING_PLAN',
          sourceEntityId: savedPlan.id,
        };
        if (existing) {
          await tx.homeBuyerTask.update({ where: { id: existing.id }, data: applicabilityData });
        } else {
          await tx.homeBuyerTask.create({
            data: {
              checklistId: checklist.id,
              actionKey: taskDefinition.actionKey,
              templateKey: taskDefinition.actionKey,
              title: taskDefinition.title,
              description: taskDefinition.description,
              phase: 'DUE_DILIGENCE',
              priority: index === 0 ? 'NOW' : 'SOON',
              taskType: taskDefinition.taskType,
              checklistSection: 'FINANCING_APPRAISAL',
              evidenceRequirement: taskDefinition.taskType === 'DOCUMENT' ? 'REQUIRED' : 'NONE',
              required: true,
              blocking: true,
              dueAt: new Date(anchor.getTime() + taskDefinition.anchorOffsetDays * DAY_MS),
              anchorOffsetDays: taskDefinition.anchorOffsetDays,
              assignedToUserId: userId,
              sourceType: 'SYSTEM',
              sortOrder: 30 + index,
              ...applicabilityData,
            },
          });
        }
      }
    });

    return this.getPurchaseFinancingPlan(userId, propertyId);
  }

  static async getInspectionPlan(userId: string, propertyId: string) {
    const access = await this.assertAccess(userId, propertyId, 'VIEWER');
    const [plan, latestReport, propertyContext] = await Promise.all([
      prisma.buyerInspectionPlan.findUnique({ where: { propertyId } }),
      prisma.inspectionReport.findFirst({
        where: { propertyId, reportType: 'PRE_PURCHASE' },
        orderBy: [{ inspectionDate: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          status: true,
          inspectionDate: true,
          totalFindings: true,
          openFindings: true,
          safetyFindings: true,
          majorFindings: true,
        },
      }),
      getPropertyContext(propertyId, { userId }, {
        scopes: ['CORE', 'LOCATION', 'STRUCTURE', 'EXTERIOR', 'RESPONSIBILITY', 'SYSTEMS', 'SAFETY'],
      }),
    ]);
    // The reinspection proof reference is a Home Record id (Documents slice S5b-2); resolved with the caller's role so an owner-only record
    // is not disclosed to a member who cannot see it.
    const reinspectionProofDocument = plan?.reinspectionProofDocumentId
      ? (await resolvePropertyDocuments({ propertyId, role: access.role, ids: [plan.reinspectionProofDocumentId] }))
        .map(toWorkflowDocumentSummary)[0] ?? null
      : null;
    return { plan: plan ? { ...plan, reinspectionProofDocument } : null, latestReport, recommendations: composeBuyerInspectionModules(propertyContext) };
  }

  static async updateInspectionPlan(
    userId: string,
    propertyId: string,
    input: BuyerInspectionPlanInput,
  ) {
    const access = await this.assertAccess(userId, propertyId);
    await assertBuyerPlanWritable(propertyId);
    const checklist = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
    const existing = await prisma.buyerInspectionPlan.findUnique({ where: { propertyId } });

    // The reinspection proof reference is a Home Record id (Documents slice S5b-2), resolved with the caller's role.
    await assertPropertyDocumentsExist(
      { propertyId, role: access.role, ids: [input.reinspectionProofDocumentId] },
      () => new APIError('Reinspection proof document not found.', 404, 'DOCUMENT_NOT_FOUND'),
    );

    const date = (value: string | null | undefined, fallback: Date | null = null) =>
      value === undefined ? fallback : value ? new Date(value) : null;
    const scheduledAt = date(input.scheduledAt, existing?.scheduledAt ?? null);
    const appointmentCompletedAt = date(input.appointmentCompletedAt, existing?.appointmentCompletedAt ?? null);
    const reportDueAt = date(input.reportDueAt, existing?.reportDueAt ?? null);
    const contingencyDueAt = date(input.contingencyDueAt, existing?.contingencyDueAt ?? null);
    const reinspectionRequired = input.reinspectionRequired ?? existing?.reinspectionRequired ?? false;
    const reinspectionScheduledAt = date(input.reinspectionScheduledAt, existing?.reinspectionScheduledAt ?? null);
    const reinspectionCompletedAt = date(input.reinspectionCompletedAt, existing?.reinspectionCompletedAt ?? null);
    const reinspectionProofDocumentId = input.reinspectionProofDocumentId === undefined
      ? existing?.reinspectionProofDocumentId ?? null
      : input.reinspectionProofDocumentId;
    await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const savedPlan = await tx.buyerInspectionPlan.upsert({
        where: { propertyId },
        create: {
          checklistId: checklist.id,
          propertyId,
          scheduledAt,
          appointmentCompletedAt,
          accessNotes: input.accessNotes,
          attendees: input.attendees ?? [],
          reportDueAt,
          contingencyDueAt,
          scopeNotes: input.scopeNotes,
          specialistScopes: input.specialistScopes ?? [],
          propertyQuestions: input.propertyQuestions ?? [],
          reinspectionRequired,
          reinspectionScheduledAt,
          reinspectionCompletedAt,
          reinspectionProofDocumentId,
          reinspectionNotes: input.reinspectionNotes,
        },
        update: {
          scheduledAt,
          appointmentCompletedAt,
          accessNotes: input.accessNotes,
          attendees: input.attendees,
          reportDueAt,
          contingencyDueAt,
          scopeNotes: input.scopeNotes,
          specialistScopes: input.specialistScopes,
          propertyQuestions: input.propertyQuestions,
          reinspectionRequired,
          reinspectionScheduledAt,
          reinspectionCompletedAt,
          reinspectionProofDocumentId,
          reinspectionNotes: input.reinspectionNotes,
        },
      });

      const inspectionTask = await tx.homeBuyerTask.findUnique({
        where: { checklistId_actionKey: { checklistId: checklist.id, actionKey: BUYER_ACTION_KEYS.INSPECTION_PLAN_CONFIRM } },
      });
      const inspectionTaskStatus = appointmentCompletedAt
        ? 'COMPLETED' as const
        : scheduledAt ? 'IN_PROGRESS' as const : 'PENDING' as const;
      const inspectionTaskData = {
        status: inspectionTask && ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(inspectionTask.status)
          ? inspectionTask.status
          : inspectionTaskStatus,
        dueAt: inspectionTask?.userEditedAt ? inspectionTask.dueAt : scheduledAt,
        statusReason: scheduledAt ? `Inspection scheduled for ${scheduledAt.toISOString()}.` : null,
        ...(appointmentCompletedAt ? {
          completedAt: appointmentCompletedAt,
          completedByUserId: userId,
          completionMethod: 'INSPECTION_CONFIRMATION' as const,
          completionEvidenceJson: { inspectionPlanId: savedPlan.id, completedAt: appointmentCompletedAt.toISOString() },
        } : {}),
      };
      if (inspectionTask) {
        await tx.homeBuyerTask.update({ where: { id: inspectionTask.id }, data: inspectionTaskData });
      } else {
        await tx.homeBuyerTask.create({
          data: {
            checklistId: checklist.id,
            actionKey: BUYER_ACTION_KEYS.INSPECTION_PLAN_CONFIRM,
            title: 'Confirm the inspection and due-diligence plan',
            description: 'Record inspection timing, access, scope, attendees, report timing, and contingency deadline.',
            phase: 'DUE_DILIGENCE',
            priority: 'NOW',
            taskType: 'SERVICE',
            checklistSection: 'INSPECTION_DUE_DILIGENCE',
            evidenceRequirement: 'OPTIONAL',
            required: true,
            sourceType: 'SYSTEM',
            assignedToUserId: userId,
            ...inspectionTaskData,
          },
        });
      }

      const reinspectionTask = await tx.homeBuyerTask.findUnique({
        where: { checklistId_actionKey: { checklistId: checklist.id, actionKey: BUYER_ACTION_KEYS.INSPECTION_REINSPECTION } },
      });
      if (reinspectionRequired) {
        const reinspectionStatus = reinspectionCompletedAt
          ? 'COMPLETED' as const
          : reinspectionScheduledAt ? 'IN_PROGRESS' as const : 'PENDING' as const;
        const reinspectionData = {
          status: reinspectionTask && ['COMPLETED', 'CANCELLED'].includes(reinspectionTask.status)
            ? reinspectionTask.status
            : reinspectionStatus,
          dueAt: reinspectionTask?.userEditedAt ? reinspectionTask.dueAt : (reinspectionScheduledAt ?? contingencyDueAt),
          statusReason: reinspectionScheduledAt ? `Reinspection scheduled for ${reinspectionScheduledAt.toISOString()}.` : 'Reinspection or documentary repair proof is required.',
          ...(reinspectionCompletedAt ? {
            completedAt: reinspectionCompletedAt,
            completedByUserId: userId,
            completionMethod: reinspectionProofDocumentId ? 'DOCUMENT' as const : 'INSPECTION_CONFIRMATION' as const,
            completionDocumentId: reinspectionProofDocumentId,
            completionEvidenceJson: {
              completedAt: reinspectionCompletedAt.toISOString(),
              proofDocumentId: reinspectionProofDocumentId,
            },
          } : {}),
        };
        if (reinspectionTask) {
          await tx.homeBuyerTask.update({ where: { id: reinspectionTask.id }, data: reinspectionData });
        } else {
          await tx.homeBuyerTask.create({
            data: {
              checklistId: checklist.id,
              actionKey: BUYER_ACTION_KEYS.INSPECTION_REINSPECTION,
              title: 'Confirm agreed repairs before the contingency deadline',
              description: 'Schedule reinspection or attach documentary proof for agreed seller repairs.',
              phase: 'DUE_DILIGENCE',
              priority: 'NOW',
              taskType: 'SERVICE',
              checklistSection: 'INSPECTION_DUE_DILIGENCE',
              evidenceRequirement: 'REQUIRED',
              required: true,
              blocking: true,
              sourceType: 'SYSTEM',
              assignedToUserId: userId,
              ...reinspectionData,
            },
          });
        }
      } else if (reinspectionTask && !['COMPLETED', 'CANCELLED'].includes(reinspectionTask.status)) {
        await tx.homeBuyerTask.update({
          where: { id: reinspectionTask.id },
          data: { status: 'NOT_NEEDED', statusReason: 'No reinspection or repair proof is currently required.' },
        });
      }

      await tx.buyerJourneyMilestone.upsert({
        where: { checklistId_milestoneKey: { checklistId: checklist.id, milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION } },
        create: {
          checklistId: checklist.id,
          milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION,
          type: 'INSPECTION',
          status: appointmentCompletedAt ? 'COMPLETED' : scheduledAt ? 'IN_PROGRESS' : 'NOT_STARTED',
          dueAt: scheduledAt,
          completedAt: appointmentCompletedAt,
          sourceType: 'BUYER_INSPECTION_PLAN',
          confidence: scheduledAt ? 1 : null,
        },
        update: {
          status: appointmentCompletedAt ? 'COMPLETED' : scheduledAt ? 'IN_PROGRESS' : 'NOT_STARTED',
          dueAt: scheduledAt,
          completedAt: appointmentCompletedAt,
          sourceType: 'BUYER_INSPECTION_PLAN',
          confidence: scheduledAt ? 1 : null,
        },
      });
      await tx.buyerJourneyMilestone.upsert({
        where: { checklistId_milestoneKey: { checklistId: checklist.id, milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION_CONTINGENCY } },
        create: {
          checklistId: checklist.id,
          milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION_CONTINGENCY,
          type: 'INSPECTION_CONTINGENCY',
          dueAt: contingencyDueAt,
          sourceType: 'BUYER_INSPECTION_PLAN',
          confidence: contingencyDueAt ? 1 : null,
        },
        update: {
          dueAt: contingencyDueAt,
          sourceType: 'BUYER_INSPECTION_PLAN',
          confidence: contingencyDueAt ? 1 : null,
        },
      });
    });

    return this.getInspectionPlan(userId, propertyId);
  }

  static async getEvidenceReview(userId: string, propertyId: string) {
    const access = await this.assertAccess(userId, propertyId, 'VIEWER');
    const [reports, documents] = await Promise.all([
      prisma.inspectionReport.findMany({
        where: { propertyId, status: { not: 'ARCHIVED' } },
        orderBy: { inspectionDate: 'desc' },
        include: {
          findings: {
            orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              reportId: true,
              homeSystem: true,
              subsystem: true,
              location: true,
              severity: true,
              status: true,
              inspectorDescription: true,
              aiInterpretation: true,
              estimatedCostCentsLow: true,
              estimatedCostCentsHigh: true,
              extractionConfidence: true,
              buyerDisposition: true,
              buyerDispositionNotes: true,
              buyerDispositionAt: true,
              buyerTaskId: true,
              buyerGuidanceJourneyId: true,
              buyerRepairJourneyId: true,
              buyerOutcomeDocumentId: true,
              buyerOutcomeDocument: {
                select: { title: true, verificationStatus: true },
              },
            },
          },
        },
      }),
      // The property's documents: Home Records and the transitional legacy vault, both listed and both verifiable/rejectable here.
      listPropertyDocuments({ propertyId, role: access.role, includeLegacy: true }),
    ]);
    // Verification (verify or reject with notes) now applies to both stores: a Home Record's own verificationStatus (see verifyDocument
    // below, which routes to homeRecordsService.setVerification) or a transitional legacy document's status update.
    const full = readsFindingText(access.role);
    return {
      reports: reports.map((report) => ({ ...report, findings: report.findings.map((finding) => findingFor(finding, full)) })),
      documents: documents.items.map((document) => ({
        id: document.id,
        name: document.title,
        type: document.kind,
        description: document.description,
        verificationStatus: document.verification,
        verifiedAt: null as Date | null,
        parserVersion: null as string | null,
        ocrQualityScore: null as number | null,
        createdAt: document.addedAt,
        source: document.source,
      })),
    };
  }

  static async verifyDocument(userId: string, propertyId: string, documentId: string, input: {
    status: Extract<DocumentVerificationStatus, 'VERIFIED' | 'REJECTED'>;
    notes?: string | null;
  }) {
    const access = await this.assertAccess(userId, propertyId);
    await assertBuyerPlanWritable(propertyId);
    // A Home Record is verified on the record itself (the buyer's note is the record's verification note); a transitional legacy document keeps
    // its own status update until its domain converts.
    const record = await prisma.propertyRecord.findFirst({ where: { id: documentId, propertyId }, select: { id: true } });
    if (record) {
      return homeRecordsService.setVerification({ propertyId, recordId: documentId, userId, role: access.role, status: input.status, notes: input.notes ?? null });
    }
    const document = await prisma.document.findFirst({ where: { id: documentId, propertyId } });
    if (!document) throw new APIError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    const metadata = document.metadata && typeof document.metadata === 'object' && !Array.isArray(document.metadata)
      ? document.metadata as Record<string, unknown> : {};
    return prisma.document.update({
      where: { id: documentId },
      data: {
        verificationStatus: input.status,
        verifiedAt: input.status === 'VERIFIED' ? new Date() : null,
        verifiedByUserId: input.status === 'VERIFIED' ? userId : null,
        metadata: { ...metadata, buyerReviewNotes: input.notes ?? null, buyerReviewedAt: new Date().toISOString() } as Prisma.InputJsonValue,
      },
      select: { id: true, verificationStatus: true, verifiedAt: true },
    });
  }

  static async dispositionFinding(userId: string, propertyId: string, findingId: string, input: {
    disposition: Exclude<BuyerFindingDisposition, 'PENDING_REVIEW'>;
    notes?: string | null;
    assignedToUserId?: string | null;
    dueAt?: string | null;
  }) {
    await this.assertAccess(userId, propertyId);
    await assertBuyerPlanWritable(propertyId);
    const finding = await prisma.inspectionFinding.findFirst({
      where: { id: findingId, propertyId },
      include: { report: { select: { id: true, status: true, inspectionDate: true } } },
    });
    if (!finding) throw new APIError('Inspection finding not found.', 404, 'FINDING_NOT_FOUND');
    if (finding.report.status !== 'CONFIRMED') {
      throw new APIError('Confirm the inspection report before classifying findings.', 409, 'REPORT_NOT_CONFIRMED');
    }

    if (input.assignedToUserId) {
      const member = await prisma.householdMember.findUnique({
        where: { propertyId_userId: { propertyId, userId: input.assignedToUserId } },
      });
      if (!member) throw new APIError('Assigned user is not in this property household.', 400, 'INVALID_ASSIGNEE');
    }

    let taskId: string | null = finding.buyerTaskId;
    let journeyId: string | null = finding.buyerGuidanceJourneyId;
    let repairJourneyId: string | null = finding.buyerRepairJourneyId;
    let canonicalWorkItemId: string | null = null;
    let checklistId: string | null = null;
    const createsTask = input.disposition === 'PRE_CLOSE_NEGOTIATION' || input.disposition === 'POST_CLOSE_ACTION';
    if (createsTask) {
      const plan = await HomeBuyerTaskService.getOrCreateChecklist(userId, propertyId);
      checklistId = plan.id;

      // The buyer's actionable disposition reopens a previously dismissed or
      // accepted-as-is finding, so resolve identity from the post-write state.
      const proposal = inspectionFindingSourceAdapter.propose({ ...finding, status: 'OPEN' }, propertyId);
      if (proposal) {
        let workItem = await resolveAndUpsertWorkItem(proposal);
        if (workItem.state === 'CANDIDATE') {
          workItem = await transitionWorkItem({
            workItemId: workItem.id,
            to: 'ACCEPTED',
            actorType: 'USER',
            actorUserId: userId,
            idempotencyKey: `buyer-finding-accepted:${workItem.id}`,
          });
        }
        canonicalWorkItemId = workItem.id;
      }

      if (finding.severity === 'SAFETY' || finding.severity === 'MAJOR') {
        const result = await guidanceJourneyService.ingestSignal({
          propertyId,
          inventoryItemId: finding.inventoryItemId,
          signalIntentFamily: 'inspection_followup_needed',
          issueDomain: 'MAINTENANCE',
          severity: guidanceSeverity(finding.severity),
          severityScore: finding.severity === 'SAFETY' ? 100 : 80,
          confidenceScore: finding.extractionConfidence === 'HIGH' ? 0.9 : finding.extractionConfidence === 'MEDIUM' ? 0.7 : 0.5,
          sourceType: 'INSPECTION',
          sourceFeatureKey: 'buyer_acquisition_plan',
          sourceToolKey: 'inspection-report',
          sourceEntityType: 'INSPECTION_FINDING',
          sourceEntityId: finding.id,
          dedupeKey: `${propertyId}:inspection_followup_needed:INSPECTION_FINDING:${finding.id}`,
          duplicateGroupKey: `${propertyId}:inspection-finding:${finding.id}`,
          payloadJson: {
            findingId: finding.id,
            reportId: finding.report.id,
            homeSystem: finding.homeSystem,
            severity: finding.severity,
            description: finding.inspectorDescription,
            buyerDisposition: input.disposition,
            observedAt: finding.report.inspectionDate.toISOString(),
          },
          actorUserId: userId,
        });
        journeyId = result.journey.id;
        const repairResult = await guidanceJourneyService.ingestSignal({
          propertyId,
          inventoryItemId: finding.inventoryItemId,
          signalIntentFamily: 'maintenance_failure_risk',
          issueDomain: 'ASSET_LIFECYCLE',
          severity: guidanceSeverity(finding.severity),
          severityScore: finding.severity === 'SAFETY' ? 100 : 80,
          confidenceScore: finding.extractionConfidence === 'HIGH' ? 0.9 : finding.extractionConfidence === 'MEDIUM' ? 0.7 : 0.5,
          sourceType: 'INSPECTION',
          sourceFeatureKey: 'buyer_acquisition_plan',
          sourceToolKey: 'buyer-plan',
          sourceEntityType: 'INSPECTION_FINDING',
          sourceEntityId: finding.id,
          dedupeKey: `${propertyId}:maintenance_failure_risk:INSPECTION_FINDING:${finding.id}`,
          duplicateGroupKey: `${propertyId}:major-repair:inspection-finding:${finding.id}`,
          missingContextKeys: finding.inventoryItemId ? [] : [GUIDANCE_CONTEXT_KEYS.INVENTORY_ITEM_LINK],
          payloadJson: {
            findingId: finding.id,
            reportId: finding.report.id,
            homeSystem: finding.homeSystem,
            severity: finding.severity,
            description: finding.inspectorDescription,
            buyerDisposition: input.disposition,
            branchSourceJourneyId: journeyId,
            observedAt: finding.report.inspectionDate.toISOString(),
          },
          actorUserId: userId,
        });
        repairJourneyId = repairResult.journey.id;
      }
    }

    const dismissed = input.disposition === 'DISMISSED';
    const verifiedFact = input.disposition === 'VERIFIED_FACT';
    const updated = await prisma.$transaction(async (tx) => {
      await lockBuyerPlan(tx, propertyId);
      const now = new Date();
      const linkedJourneyIds = Array.from(new Set([
        finding.buyerGuidanceJourneyId,
        finding.buyerRepairJourneyId,
        journeyId,
        repairJourneyId,
      ].filter(Boolean) as string[]));

      if (createsTask && checklistId) {
        const actionKey = `buyer:inspection-finding:${finding.id}`;
        const existing = await tx.homeBuyerTask.findUnique({
          where: { checklistId_actionKey: { checklistId, actionKey } },
        });
        const phase: BuyerPlanPhase = input.disposition === 'PRE_CLOSE_NEGOTIATION' ? 'DUE_DILIGENCE' : 'FIRST_30_DAYS';
        const title = `${input.disposition === 'PRE_CLOSE_NEGOTIATION' ? 'Negotiate' : 'Address'} ${finding.homeSystem.toLowerCase().replace(/_/g, ' ')} finding`;
        const canonicalTaskData: Pick<Prisma.HomeBuyerTaskUncheckedCreateInput,
          'title' | 'description' | 'phase' | 'priority' | 'sourceType' | 'sourceEntityType' |
          'sourceEntityId' | 'homeActionKey' | 'guidanceJourneyId' | 'canonicalWorkItemId'> = {
          title,
          description: finding.inspectorDescription,
          phase,
          priority: severityPriority(finding.severity),
          sourceType: 'INSPECTION_FINDING' as const,
          sourceEntityType: 'INSPECTION_FINDING',
          sourceEntityId: finding.id,
          homeActionKey: `inspection:${finding.id}`,
          guidanceJourneyId: repairJourneyId ?? journeyId,
          canonicalWorkItemId,
        };
        const task = existing
          ? await tx.homeBuyerTask.update({
            where: { id: existing.id },
            data: {
              ...canonicalTaskData,
              status: ['NOT_NEEDED', 'CANCELLED'].includes(existing.status) ? 'PENDING' : existing.status,
              completedAt: ['NOT_NEEDED', 'CANCELLED'].includes(existing.status) ? null : existing.completedAt,
              ...(input.dueAt !== undefined
                ? { dueAt: input.dueAt ? new Date(input.dueAt) : null }
                : {}),
              ...(input.assignedToUserId !== undefined ? { assignedToUserId: input.assignedToUserId } : {}),
            },
          })
          : await tx.homeBuyerTask.create({
            data: {
              checklistId,
              actionKey,
              ...canonicalTaskData,
              dueAt: input.dueAt ? new Date(input.dueAt) : null,
              assignedToUserId: input.assignedToUserId ?? userId,
            },
          });
        taskId = task.id;

        if (canonicalWorkItemId) {
          const guidanceExecutions = new Map<string, 'PRIMARY' | 'SUPPORTING'>();
          if (journeyId) guidanceExecutions.set(journeyId, 'SUPPORTING');
          if (repairJourneyId) guidanceExecutions.set(repairJourneyId, 'PRIMARY');
          for (const [executionEntityId, role] of guidanceExecutions) {
            await tx.operationalWorkExecution.upsert({
              where: {
                workItemId_executionType_executionEntityId: {
                  workItemId: canonicalWorkItemId,
                  executionType: 'GUIDANCE',
                  executionEntityId,
                },
              },
              create: {
                workItemId: canonicalWorkItemId,
                executionType: 'GUIDANCE',
                executionEntityId,
                role,
                responsibleParty: 'UNKNOWN',
              },
              update: { role },
            });
          }
        }

        if (linkedJourneyIds.length) {
          const linkedJourneys = await tx.guidanceJourney.findMany({
            where: { id: { in: linkedJourneyIds }, propertyId },
            select: { id: true, primarySignalId: true, status: true },
          });
          await tx.guidanceJourney.updateMany({
            where: {
              id: { in: linkedJourneys.map((item) => item.id) },
              status: { in: ['DISMISSED', 'ARCHIVED', 'ABORTED'] },
            },
            data: { status: 'ACTIVE', completedAt: null },
          });
          const signalIds = linkedJourneys.map((item) => item.primarySignalId).filter(Boolean) as string[];
          if (signalIds.length) {
            await tx.guidanceSignal.updateMany({
              where: { id: { in: signalIds }, propertyId },
              data: { status: 'ACTIVE', archivedAt: null },
            });
          }
        }
      } else {
        if (finding.buyerTaskId) {
          await tx.homeBuyerTask.updateMany({
            where: {
              id: finding.buyerTaskId,
              checklist: { propertyId },
              status: { in: ['PENDING', 'IN_PROGRESS', 'BLOCKED'] },
            },
            data: { status: 'NOT_NEEDED', completedAt: null },
          });
        }
        if (linkedJourneyIds.length) {
          const linkedJourneys = await tx.guidanceJourney.findMany({
            where: { id: { in: linkedJourneyIds }, propertyId },
            select: { id: true, primarySignalId: true },
          });
          await tx.guidanceJourney.updateMany({
            where: { id: { in: linkedJourneys.map((item) => item.id) }, propertyId },
            data: { status: 'DISMISSED', completedAt: now },
          });
          const signalIds = linkedJourneys.map((item) => item.primarySignalId).filter(Boolean) as string[];
          if (signalIds.length) {
            await tx.guidanceSignal.updateMany({
              where: { id: { in: signalIds }, propertyId },
              data: { status: 'ARCHIVED', archivedAt: now },
            });
          }
        }
      }

      const row = await tx.inspectionFinding.update({
        where: { id: finding.id },
        data: {
          buyerDisposition: input.disposition,
          buyerDispositionNotes: input.notes ?? null,
          buyerDispositionAt: now,
          buyerDispositionByUserId: userId,
          buyerTaskId: taskId,
          buyerGuidanceJourneyId: journeyId,
          buyerRepairJourneyId: repairJourneyId,
          status: dismissed ? 'DISMISSED' : verifiedFact ? 'ACCEPTED_AS_IS' : 'OPEN',
          resolutionMethod: dismissed ? 'DISMISSED' : null,
          resolutionNotes: dismissed ? input.notes ?? 'Dismissed during buyer review' : null,
          resolvedAt: dismissed ? now : null,
        },
      });
      const openFindings = await tx.inspectionFinding.count({
        where: { reportId: finding.report.id, status: 'OPEN' },
      });
      await tx.inspectionReport.update({
        where: { id: finding.report.id },
        data: { openFindings },
      });
      return row;
    });
    return { finding: updated, taskId, guidanceJourneyId: journeyId, repairJourneyId };
  }

  static async ensureRecurringHandoff(userId: string, propertyId: string, now = new Date()) {
    await this.assertAccess(userId, propertyId);
    const plan = await prisma.homeBuyerChecklist.findUnique({
      where: { propertyId },
      include: {
        property: { select: { onboarding: { select: { ownershipState: true } } } },
      },
    });
    if (!plan) return { handedOff: false, reason: 'NO_BUYER_PLAN', taskCount: 0, strandedTaskCount: 0 };
    if (plan.handoffCompletedAt) return { handedOff: true, reason: 'ALREADY_HANDED_OFF', taskCount: 0, strandedTaskCount: 0 };
    if (!plan.ownershipStartedAt || !['CLOSED', 'MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90'].includes(plan.stage)) {
      return { handedOff: false, reason: 'OWNERSHIP_NOT_CONFIRMED', taskCount: 0, strandedTaskCount: 0 };
    }

    const day91Reached = now.getTime() >= plan.ownershipStartedAt.getTime() + 90 * DAY_MS;
    const established = plan.property.onboarding?.ownershipState === 'ESTABLISHED_OWNER';
    if (!day91Reached && !established) return { handedOff: false, reason: 'NOT_DUE', taskCount: 0, strandedTaskCount: 0 };
    assertBuyerJourneyStageTransition(plan.stage, 'HANDED_OFF');

    const result = await prisma.$transaction(async (tx) => {
      const strandedTaskCount = await tx.homeBuyerTask.count({
        where: {
          checklistId: plan.id,
          status: { in: ['PENDING', 'IN_PROGRESS', 'BLOCKED'] },
          phase: { in: ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'] },
        },
      });
      if (strandedTaskCount > 0) return { handedOff: false as const, taskCount: 0, strandedTaskCount };

      const claimed = await tx.homeBuyerChecklist.updateMany({
        where: {
          id: plan.id,
          status: { in: ['ACTIVE', 'PAUSED'] },
          stage: { in: ['CLOSED', 'MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90'] },
          ownershipStartedAt: { not: null },
          handoffCompletedAt: null,
        },
        data: {
          status: 'HANDED_OFF',
          stage: 'HANDED_OFF',
          completedAt: now,
          lastStageChangedAt: now,
          transitionedToRecurringAt: now,
          handoffCompletedAt: now,
        },
      });
      if (claimed.count !== 1) {
        throw new APIError('The buyer journey changed before handoff completed.', 409, 'BUYER_HANDOFF_TRANSITION_CONFLICT');
      }

      const ownershipTasks = await tx.homeBuyerTask.findMany({
        where: {
          checklistId: plan.id,
          status: { in: ['PENDING', 'IN_PROGRESS', 'BLOCKED'] },
          phase: { in: ['MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'] },
        },
      });
      let taskCount = 0;
      for (const task of ownershipTasks) {
        const maintenanceId = await this.materializeHandoffTask(
          tx, propertyId, task, now, 'BUYER_90_DAY_HANDOFF', 'BUYER_90_DAY_PLAN',
        );
        await tx.homeBuyerTask.update({
          where: { id: task.id },
          data: { handedOffMaintenanceTaskId: maintenanceId },
        });
        if (maintenanceId && task.sourceEntityType === 'INSPECTION_FINDING' && task.sourceEntityId) {
          await tx.inspectionFinding.updateMany({
            where: { id: task.sourceEntityId, propertyId },
            data: { buyerMaintenanceTaskId: maintenanceId },
          });
        }
        taskCount += 1;
      }
      await tx.propertyOnboarding.updateMany({
        where: {
          propertyId,
          entryPath: 'EXISTING_HOME_PURCHASE',
          ownershipState: { in: ['RECENT_OWNER', 'ESTABLISHED_OWNER'] },
        },
        data: { ownershipState: 'ESTABLISHED_OWNER' },
      });
      return { handedOff: true as const, taskCount, strandedTaskCount: 0 };
    });
    if (!result.handedOff) {
      return { ...result, reason: 'STRANDED_PRE_CLOSE_WORK' };
    }
    return { ...result, reason: day91Reached ? 'DAY_91_REACHED' : 'OWNERSHIP_ESTABLISHED' };
  }

  static async getAcceptanceStatus(userId: string, propertyId: string) {
    await this.assertAccess(userId, propertyId, 'VIEWER');
    const plan = await prisma.homeBuyerChecklist.findUnique({ where: { propertyId }, include: { tasks: true } });
    if (!plan) throw new APIError('Buyer plan not found.', 404, 'BUYER_PLAN_NOT_FOUND');
    const [findingTotal, reviewedFindings, materialTotal, materialBranched, verifiedDocuments, documentTotal] = await Promise.all([
      prisma.inspectionFinding.count({ where: { propertyId, report: { status: 'CONFIRMED' } } }),
      prisma.inspectionFinding.count({ where: { propertyId, buyerDisposition: { not: 'PENDING_REVIEW' } } }),
      prisma.inspectionFinding.count({ where: { propertyId, severity: { in: ['SAFETY', 'MAJOR'] }, buyerDisposition: { in: ['PRE_CLOSE_NEGOTIATION', 'POST_CLOSE_ACTION'] } } }),
      prisma.inspectionFinding.count({ where: { propertyId, severity: { in: ['SAFETY', 'MAJOR'] }, buyerDisposition: { in: ['PRE_CLOSE_NEGOTIATION', 'POST_CLOSE_ACTION'] }, buyerRepairJourneyId: { not: null } } }),
      // Verified and total documents on file, from Home Records and the transitional legacy vault.
      countPropertyDocuments({ propertyId, includeLegacy: true, verifiedOnly: true }).then((counts) => counts.total),
      countPropertyDocuments({ propertyId, includeLegacy: true }).then((counts) => counts.total),
    ]);
    const assignedTasks = plan.tasks.filter((task) => task.assignedToUserId).length;
    const completedTasks = plan.tasks.filter((task) => task.status === 'COMPLETED').length;
    return {
      propertyId,
      planStatus: plan.status,
      findings: { total: findingTotal, reviewed: reviewedFindings, material: materialTotal, materialBranched },
      documents: { total: documentTotal, verified: verifiedDocuments },
      tasks: { total: plan.tasks.length, assigned: assignedTasks, completed: completedTasks },
      handoff: { completed: Boolean(plan.handoffCompletedAt), completedAt: plan.handoffCompletedAt },
      acceptanceReady: findingTotal === reviewedFindings
        && materialTotal === materialBranched
        && assignedTasks === plan.tasks.length
        && documentTotal === verifiedDocuments
        && Boolean(plan.handoffCompletedAt),
    };
  }
}
