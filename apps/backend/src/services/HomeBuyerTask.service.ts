import {
  BuyerMilestoneStatus,
  BuyerMilestoneType,
  BuyerPlanPhase,
  BuyerPlanPriority,
  BuyerTaskSourceType,
  HomeBuyerTask,
  HomeBuyerTaskStatus,
  RecurrenceFrequency,
  ServiceCategory,
  Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { resolvePropertyAccess, ROLE_RANK } from './propertyAccess.service';
import { APIError } from '../middleware/error.middleware';
import {
  BUYER_ACTION_KEYS,
  BUYER_CHECKLIST_TEMPLATE_VERSION,
  BUYER_MILESTONE_KEYS,
  BuyerClosingHomeResponseSchema,
  BuyerImportReadinessSchema,
  BuyerPlanOverviewSchema,
} from '../productFramework/buyerAcquisition.contract';
import { getPropertyContext } from '../modules/propertyContext';
import { documentVerificationStats } from './propertyDocuments/propertyDocumentInventory.service';
import {
  BUYER_PHASE_CHECKLIST_TEMPLATE_VERSION,
  composeBuyerChecklist,
} from './buyerChecklistComposition.service';

type TaskInput = {
  title: string;
  description?: string;
  actionKey?: string;
  phase?: BuyerPlanPhase;
  priority?: BuyerPlanPriority;
  dueAt?: string | Date | null;
  serviceCategory?: ServiceCategory | null;
  assignedToUserId?: string | null;
  sourceType?: BuyerTaskSourceType;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  guidanceJourneyId?: string | null;
  homeActionKey?: string | null;
  completionEvidenceJson?: Record<string, unknown> | null;
};

export type BuyerEntryPlanInput = {
  purchaseStage: 'EXPLORING' | 'OFFER_MADE' | 'UNDER_CONTRACT';
  targetCloseDate?: string | null;
  moveInDate?: string | null;
  inspectionStatus: 'NOT_SCHEDULED' | 'SCHEDULED' | 'REPORT_AVAILABLE' | 'REVIEWED';
};

const DAY_MS = 24 * 60 * 60 * 1_000;

function offsetDate(anchor: Date, days: number): Date {
  return new Date(anchor.getTime() + days * DAY_MS);
}

function customActionKey(title: string): string {
  const slug = title.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `buyer:user:${slug || 'task'}:${Date.now()}`;
}

function entryStage(input: BuyerEntryPlanInput): 'EXPLORING' | 'OFFER_CONTRACT' | 'DUE_DILIGENCE' {
  if (input.purchaseStage === 'UNDER_CONTRACT') return 'DUE_DILIGENCE';
  if (input.purchaseStage === 'OFFER_MADE') return 'OFFER_CONTRACT';
  return 'EXPLORING';
}

function taskAnchorForEntry(
  phase: BuyerPlanPhase,
  plan: { planStartDate: Date; targetCloseDate: Date | null; moveInDate: Date | null },
): Date {
  if (['OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'].includes(phase)) {
    return plan.targetCloseDate ?? plan.planStartDate;
  }
  if (['MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'].includes(phase)) {
    return plan.moveInDate ?? plan.targetCloseDate ?? plan.planStartDate;
  }
  return plan.planStartDate;
}

// Exported (previously module-private) for B02's phase-filter fix
// (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md) --
// Ask needed the SAME phase->lane grouping already used for readinessLanes
// below, not a second, independently-maintained mapping that could drift.
export const CLOSING_HOME_LANES = [
  { key: 'CONTRACT' as const, label: 'Contract', phases: ['OFFER_CONTRACT'] as BuyerPlanPhase[] },
  { key: 'DUE_DILIGENCE' as const, label: 'Due diligence', phases: ['DUE_DILIGENCE'] as BuyerPlanPhase[] },
  { key: 'CLOSING' as const, label: 'Closing readiness', phases: ['CLOSING_PREP'] as BuyerPlanPhase[] },
  { key: 'MOVE' as const, label: 'Move & possession', phases: ['MOVE_IN'] as BuyerPlanPhase[] },
];

// Canonical milestone->lane mapping, defined alongside CLOSING_HOME_LANES
// per explicit user design decision (B02's milestone-filtering follow-up,
// docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md) --
// tasks have their own BuyerPlanPhase already covered by CLOSING_HOME_LANES
// above; milestones are a structurally different closing-timeline concept
// (BuyerMilestoneType) with no existing phase field of their own, so this
// is a second, independent mapping, not a reuse of the first. `null` means
// "no lane applies" -- DAY_30/60/90 are genuinely post-closing (none of
// the 4 pre/at-closing lanes describe them), and CUSTOM is an arbitrary
// homeowner-defined milestone with no type-based signal to bucket by.
// Deliberately not silently forced into the nearest lane -- an explicit
// null lets callers disclose these as "not affected by this filter"
// rather than mis-attributing them.
export const BUYER_MILESTONE_TYPE_LANE: Record<BuyerMilestoneType, 'CONTRACT' | 'DUE_DILIGENCE' | 'CLOSING' | 'MOVE' | null> = {
  OFFER_SUBMITTED: 'CONTRACT',
  CONTRACT_ACCEPTED: 'CONTRACT',
  EARNEST_MONEY_DUE: 'CONTRACT',
  INSPECTION: 'DUE_DILIGENCE',
  INSPECTION_CONTINGENCY: 'DUE_DILIGENCE',
  ATTORNEY_REVIEW: 'DUE_DILIGENCE',
  FINANCING_CONTINGENCY: 'DUE_DILIGENCE',
  APPRAISAL: 'DUE_DILIGENCE',
  TITLE_SURVEY: 'DUE_DILIGENCE',
  INSURANCE_EFFECTIVE: 'CLOSING',
  CLOSING_DISCLOSURE: 'CLOSING',
  FINAL_WALKTHROUGH: 'CLOSING',
  CLOSING: 'CLOSING',
  MOVE_IN: 'MOVE',
  DAY_30: null,
  DAY_60: null,
  DAY_90: null,
  CUSTOM: null,
};

function milestoneLabel(type: string, customLabel: string | null): string {
  if (customLabel) return customLabel;
  return type.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

// B02 fix: shared by milestonesByLane/unmappedMilestones below, mirroring
// closingTaskSummary's own convention -- previously each of the 4 existing
// inline milestone-DTO constructions in this file duplicated this same
// {id, milestoneKey, type, label, status, dueAt} shape independently.
function closingMilestoneSummary(milestone: {
  id: string;
  milestoneKey: string;
  type: BuyerMilestoneType;
  customLabel: string | null;
  status: BuyerMilestoneStatus;
  dueAt: Date | null;
}) {
  return {
    id: milestone.id,
    milestoneKey: milestone.milestoneKey,
    type: milestone.type,
    label: milestoneLabel(milestone.type, milestone.customLabel),
    status: milestone.status,
    dueAt: milestone.dueAt?.toISOString() ?? null,
  };
}

function closingTaskSummary(task: {
  id: string;
  actionKey: string;
  title: string;
  description: string | null;
  status: HomeBuyerTaskStatus;
  phase: BuyerPlanPhase;
  priority: BuyerPlanPriority;
  checklistSection: HomeBuyerTask['checklistSection'];
  dueAt: Date | null;
  assignedToUserId: string | null;
}) {
  return {
    id: task.id,
    actionKey: task.actionKey,
    title: task.title,
    description: task.description,
    status: task.status,
    phase: task.phase,
    priority: task.priority,
    checklistSection: task.checklistSection,
    dueAt: task.dueAt?.toISOString() ?? null,
    assignedToUserId: task.assignedToUserId,
  };
}

function planOverviewTask(task: HomeBuyerTask) {
  return {
    id: task.id,
    actionKey: task.actionKey,
    title: task.title,
    description: task.description,
    status: task.status,
    phase: task.phase,
    priority: task.priority,
    dueAt: task.dueAt?.toISOString() ?? null,
    assignedToUserId: task.assignedToUserId,
    taskType: task.taskType,
    checklistSection: task.checklistSection,
    templateKey: task.templateKey,
    evidenceRequirement: task.evidenceRequirement,
    applicability: task.applicability,
    blocking: task.blocking,
    required: task.required,
    statusReason: task.statusReason,
    notes: task.notes,
    assignedContactId: task.assignedContactId,
    sourceType: task.sourceType,
    estimatedCostCents: task.estimatedCostCents,
    bookingId: task.bookingId,
    sortOrder: task.sortOrder,
    completedAt: task.completedAt?.toISOString() ?? null,
    completionMethod: task.completionMethod,
    completionDocumentId: task.completionDocumentId,
    canonicalWorkItemId: task.canonicalWorkItemId,
    handedOffMaintenanceTaskId: task.handedOffMaintenanceTaskId,
    updatedAt: task.updatedAt.toISOString(),
  };
}

type NextActionMilestone = {
  type: string;
  status: string;
};

const PRIORITY_RANK: Record<BuyerPlanPriority, number> = { NOW: 0, SOON: 1, PLAN: 2, CONSIDER: 3 };

function currentBuyerPhase(stage: string): BuyerPlanPhase {
  if (['EXPLORING'].includes(stage)) return 'EXPLORING';
  if (['OFFER_CONTRACT'].includes(stage)) return 'OFFER_CONTRACT';
  if (['DUE_DILIGENCE'].includes(stage)) return 'DUE_DILIGENCE';
  if (['CLOSING_PREP'].includes(stage)) return 'CLOSING_PREP';
  return 'MOVE_IN';
}

/**
 * Canonical next-action selector shared by Home and Buyer Plan.
 * Upload/review work is intentionally gated until the underlying event or
 * document exists, so the product never asks a buyer to import a report before
 * an inspection has happened.
 */
export function selectBuyerNextAction(input: {
  tasks: HomeBuyerTask[];
  stage: string;
  milestones: NextActionMilestone[];
  inspectionReportCount: number;
  now?: Date;
}): HomeBuyerTask | null {
  const now = input.now ?? new Date();
  const phase = currentBuyerPhase(input.stage);
  const inspectionComplete = input.inspectionReportCount > 0 || input.milestones.some((milestone) =>
    milestone.type === 'INSPECTION' && milestone.status === 'COMPLETED',
  );
  const reportDependentActions = new Set<string>([
    BUYER_ACTION_KEYS.INSPECTION_IMPORT,
    BUYER_ACTION_KEYS.INSPECTION_VERIFY,
    BUYER_ACTION_KEYS.NEGOTIATION_SEPARATE,
  ]);

  return input.tasks
    .filter((task) => task.applicability !== 'NOT_APPLICABLE')
    .filter((task) => !['COMPLETED', 'NOT_NEEDED', 'CANCELLED', 'BLOCKED'].includes(task.status))
    .filter((task) => inspectionComplete || !reportDependentActions.has(task.actionKey))
    .sort((left, right) => {
      const rank = (task: HomeBuyerTask) => {
        const overdue = Boolean(task.dueAt && task.dueAt.getTime() < now.getTime());
        if (overdue) return 0;
        if (task.phase === phase && (task.required || task.blocking || task.priority === 'NOW')) return 1;
        if (task.phase === phase) return 2;
        if (reportDependentActions.has(task.actionKey)) return 3;
        return 4;
      };
      const leftDue = left.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const rightDue = right.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return rank(left) - rank(right)
        || leftDue - rightDue
        || PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority]
        || left.sortOrder - right.sortOrder;
    })[0] ?? null;
}

export function buyerNextActionGuidance(task: HomeBuyerTask, propertyId: string) {
  const section = task.checklistSection ?? 'GENERAL';
  const guidanceBySection: Record<string, { consequence: string; party: string; question: string }> = {
    CONTRACT_CONTINGENCIES: {
      consequence: 'A missed confirmed contract date can reduce your options. Confirm any uncertain date with your agent or attorney.',
      party: 'Buyer agent or attorney',
      question: 'Which confirmed contract date affects me first, and what should I do before it?',
    },
    INSPECTION_DUE_DILIGENCE: {
      consequence: 'Delaying inspection preparation can leave less time to investigate findings before your deadline.',
      party: 'Inspector and buyer agent',
      question: 'For this home, what should the inspection cover and when will the report be ready?',
    },
    FINANCING_APPRAISAL: {
      consequence: 'A delayed lender item can put financing or the closing date at risk.',
      party: 'Lender or loan officer',
      question: 'What is the next item you need from me, and when is it due?',
    },
    TITLE_ESCROW_HOA: {
      consequence: 'Unresolved title or closing questions can create last-minute delays.',
      party: 'Closing professional or attorney',
      question: 'Is anything unresolved that could delay closing or possession?',
    },
    INSURANCE: {
      consequence: 'Waiting too long can limit time to compare coverage or satisfy a lender requirement.',
      party: 'Licensed insurance agent',
      question: 'What information do you need to confirm coverage by my closing date?',
    },
    MOVE_POSSESSION: {
      consequence: 'Delaying this step may make closing day or move-in more stressful.',
      party: 'Buyer and relevant professional',
      question: 'What must be confirmed before closing day, and what can wait until after move-in?',
    },
    GENERAL: {
      consequence: 'Waiting may compress the time available for later closing steps.',
      party: 'Buyer and relevant professional',
      question: 'What should I confirm before I mark this step complete?',
    },
  };
  if (['FINAL_WALKTHROUGH', 'CLOSING_DISCLOSURE_FUNDS', 'CLOSING_DAY'].includes(section)) {
    guidanceBySection[section] = {
      consequence: 'Delaying this step may leave less time to resolve a closing-day surprise.',
      party: 'Buyer agent, lender, attorney, or closing professional',
      question: 'What must I review or confirm before closing, and what can safely wait?',
    };
  }
  const copy = guidanceBySection[section] ?? guidanceBySection.GENERAL;
  const query = new URLSearchParams({ taskId: task.id, section }).toString();
  return {
    actionId: task.id,
    rationale: task.description ?? 'Completing this now keeps the closing plan accurate and reduces last-minute surprises.',
    consequenceOfDelay: copy.consequence,
    responsibleParty: copy.party,
    suggestedQuestion: copy.question,
    ctaLabel: 'Review this step',
    ctaHref: `/dashboard/properties/${propertyId}/buyer-plan?${query}`,
  };
}

/** Property-scoped acquisition and first-90-days ownership plan. */
export class HomeBuyerTaskService {
  private static visibleTask<T extends HomeBuyerTask>(task: T, owner: boolean) {
    return owner ? { ...task, hasEstimate: task.estimatedCostCents != null } : {
      hasEstimate: task.estimatedCostCents != null,
      ...task, description: null, estimatedCostCents: null, notes: null, statusReason: null,
      booking: null, bookingId: null, completionEvidenceJson: null,
      whyMatters: null, completionCriteria: null,
    };
  }

  private static async assertAccess(
    userId: string,
    propertyId: string,
    minimum: 'VIEWER' | 'CONTRIBUTOR' = 'CONTRIBUTOR',
  ) {
    const access = await resolvePropertyAccess(userId, propertyId);
    // No membership is "not found" (404, as propertyAuthMiddleware answers); a member below the required role is 403, never a 500.
    if (!access) throw new APIError('Property not found or user does not have access.', 404, 'PROPERTY_NOT_FOUND');
    if (ROLE_RANK[access.role] < ROLE_RANK[minimum]) {
      throw new APIError(`This action requires the ${minimum} role for the property.`, 403, 'HOUSEHOLD_ROLE_REQUIRED');
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: {
        id: true,
        onboarding: {
          select: { entryPath: true, ownershipState: true },
        },
        homeBuyerChecklist: { select: { id: true } },
      },
    });
    if (!property) throw new APIError('Property not found or user does not have access.', 404, 'PROPERTY_NOT_FOUND');

    const context = property.onboarding;
    const eligible = property.homeBuyerChecklist
      || context?.entryPath === 'EXISTING_HOME_PURCHASE'
      || ['SHOPPING', 'UNDER_CONTRACT', 'RECENT_OWNER'].includes(context?.ownershipState ?? '');
    if (!eligible) {
      throw new Error('The buyer acquisition plan is only available for a purchase or recent-owner property context.');
    }
    return { ...property, accessRole: access.role };
  }

  /**
   * Read-only dashboard dispatcher and bounded Buyer Closing Home payload.
   * This method never creates a plan or mutates lifecycle state, so an owned
   * property remains independent of buyer records and buyer failures.
   */
  static async getClosingHomePresentation(userId: string, propertyId: string, projection: 'DASHBOARD' | 'ASK' = 'DASHBOARD') {
    const property = await prisma.property.findFirst({
      where: {
        id: propertyId,
        OR: [
          { homeownerProfile: { userId } },
          { householdMembers: { some: { userId } } },
        ],
      },
      select: {
        id: true,
        address: true,
        city: true,
        state: true,
        zipCode: true,
        homeownerProfile: { select: { userId: true } },
        onboarding: {
          select: { entryPath: true, propertyOrigin: true, ownershipState: true },
        },
        householdMembers: {
          where: { userId },
          select: { role: true },
        },
        homeBuyerChecklist: {
          include: {
            tasks: {
              orderBy: [{ dueAt: 'asc' }, { sortOrder: 'asc' }],
            },
            milestones: {
              orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
            },
            contacts: {
              select: { id: true },
            },
          },
        },
        inspectionReports: {
          where: { status: { not: 'ARCHIVED' } },
          select: {
            status: true,
            findings: {
              where: {
                severity: { in: ['SAFETY', 'MAJOR'] },
                status: 'OPEN',
              },
              select: { id: true },
            },
          },
        },
      },
    });
    if (!property) throw new APIError('Property not found or user does not have access.', 404, 'PROPERTY_NOT_FOUND');

    const isNewHome = property.onboarding?.entryPath === 'NEW_HOME_SETUP'
      && property.onboarding.propertyOrigin === 'NEW_CONSTRUCTION';
    if (isNewHome) {
      return BuyerClosingHomeResponseSchema.parse({ presentationMode: 'NEW_HOME', overview: null });
    }

    const plan = property.homeBuyerChecklist;
    const isRecentOwner = Boolean(
      plan
      && ['ACTIVE', 'PAUSED'].includes(plan.status)
      && plan.ownershipStartedAt
      && ['CLOSED', 'MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90'].includes(plan.stage)
      && property.onboarding?.ownershipState === 'RECENT_OWNER',
    );
    const isClosingJourney = Boolean(
      plan
      && ['ACTIVE', 'PAUSED'].includes(plan.status)
      && !['CLOSED', 'HANDED_OFF'].includes(plan.stage),
    );
    const isCandidateProperty = ['CANCELLED', 'ARCHIVED'].includes(plan?.status ?? '')
      || (!plan && property.onboarding?.entryPath === 'EXISTING_HOME_PURCHASE');
    if (isCandidateProperty) {
      return BuyerClosingHomeResponseSchema.parse({ presentationMode: 'CANDIDATE', overview: null });
    }
    if (isRecentOwner && plan?.ownershipStartedAt) {
      const ownershipTasks = plan.tasks.filter((task) =>
        task.applicability !== 'NOT_APPLICABLE'
        && ['MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'].includes(task.phase),
      );
      const resolved = ownershipTasks.filter((task) =>
        ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status),
      ).length;
      const active = ownershipTasks.filter((task) =>
        ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(task.status),
      ).length;
      const total = ownershipTasks.length;
      const now = new Date();
      const daysSinceOwnershipStart = Math.min(
        90,
        Math.max(0, Math.floor((now.getTime() - plan.ownershipStartedAt.getTime()) / DAY_MS)),
      );
      const documentStats = await documentVerificationStats({ propertyId: property.id, includeLegacy: true });
      const verifiedDocumentCount = documentStats.verified;
      const openMaterialFindingCount = property.inspectionReports.reduce((count, report) => count + report.findings.length, 0);
      const activeBuyerTasks = plan.tasks.filter((task) =>
        task.applicability !== 'NOT_APPLICABLE'
        && ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(task.status),
      );
      const hasBuyerUrgency = openMaterialFindingCount > 0 || activeBuyerTasks.some((task) =>
        task.status === 'BLOCKED'
        || task.blocking
        || task.priority === 'NOW'
        || Boolean(task.dueAt && task.dueAt.getTime() <= now.getTime()),
      );
      const completedOwnershipTaskCount = ownershipTasks.filter((task) => task.status === 'COMPLETED').length;
      const successMoment = completedOwnershipTaskCount >= 2
        ? 'FIRST_90_DAY_PROGRESS'
        : verifiedDocumentCount >= 2
          ? 'VERIFIED_HOME_RECORD'
          : null;

      return BuyerClosingHomeResponseSchema.parse({
        presentationMode: 'RECENT_OWNER',
        overview: null,
        recentOwner: {
          property: {
            id: property.id,
            address: property.address,
            city: property.city,
            state: property.state,
            zipCode: property.zipCode,
          },
          journey: {
            stage: plan.stage,
            ownershipStartedAt: plan.ownershipStartedAt.toISOString(),
            daysSinceOwnershipStart,
            openFromBeforeClosing: activeBuyerTasks.filter((task) => ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'].includes(task.phase)).length,
            progress: {
              resolved,
              total,
              percent: total === 0 ? 0 : Math.round((resolved / total) * 100),
              active,
            },
          },
          evidence: {
            documentCount: documentStats.total,
            verifiedDocumentCount,
            inspectionReportCount: property.inspectionReports.length,
            openMaterialFindingCount,
          },
          advocacy: {
            eligible: Boolean(successMoment) && !hasBuyerUrgency,
            successMoment,
            inviteAvailable: property.householdMembers.some((member) => member.role === 'OWNER'),
          },
          routes: {
            plan: `/dashboard/properties/${property.id}/buyer-plan`,
            timeline: `/dashboard/properties/${property.id}/timeline`,
            homeRecords: `/dashboard/properties/${property.id}/tools/home-records`,
            homeOperations: `/dashboard/properties/${property.id}/home-operations`,
            household: `/dashboard/properties/${property.id}/household?invite=1`,
            ask: `/dashboard/ask?propertyId=${encodeURIComponent(property.id)}`,
          },
        },
      });
    }
    if (!plan || !isClosingJourney) {
      return BuyerClosingHomeResponseSchema.parse({ presentationMode: 'HOMEOWNER', overview: null });
    }

    const sharedTasks = plan.tasks.map(task => this.visibleTask(task, property.homeownerProfile?.userId === userId || property.householdMembers[0]?.role === 'OWNER'));
    const visibleTasks = sharedTasks.filter((task) =>
      task.applicability !== 'NOT_APPLICABLE'
      && !['FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'].includes(task.phase),
    );
    const activeTasks = visibleTasks.filter((task) =>
      !['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status),
    );
    // "Make this plan fit my home" is a one-time gate before the phase-ordered
    // plan (FRD §9.2), not a HomeBuyerTask itself, so it must be checked here
    // rather than left to selectBuyerNextAction's task-only ranking.
    const propertyContext = await getPropertyContext(
      propertyId,
      { userId },
      { scopes: ['CORE', 'LOCATION', 'STRUCTURE', 'EXTERIOR', 'RESPONSIBILITY', 'SYSTEMS'] },
    );
    const composition = composeBuyerChecklist(propertyContext, plan.tasks.map((task) => ({
      actionKey: task.actionKey,
      applicability: task.applicability,
      generationVersion: task.generationVersion,
    })));
    const personalization = {
      setupStatus: composition.setupStatus,
      questionsRemaining: composition.questions.length,
    };
    const nextAction = plan.status === 'PAUSED' ? null : selectBuyerNextAction({
      tasks: visibleTasks,
      stage: plan.stage,
      milestones: plan.milestones,
      inspectionReportCount: property.inspectionReports.length,
    });
    const now = new Date();
    const attentionWindowEnd = offsetDate(now, 7);
    // Attention is intentionally narrower than "incomplete". A buyer should only
    // see a warning for an actual block, an overdue item, or a blocking item due
    // within the next week. The selected next action is not repeated here.
    const blockers = activeTasks.filter((task) => {
      // Ask's deadline list stands alone, without the dashboard's separate next-action card.
      if (projection === 'DASHBOARD' && task.id === nextAction?.id) return false;
      if (task.status === 'BLOCKED') return true;
      if (task.dueAt && task.dueAt.getTime() < now.getTime()) return true;
      return Boolean(task.blocking && task.dueAt && task.dueAt.getTime() <= attentionWindowEnd.getTime());
    });
    const upcomingDeadlines = [
      ...activeTasks
        .filter((task) => task.dueAt)
        .map((task) => ({
          id: `task:${task.id}`,
          source: 'TASK' as const,
          sourceId: task.id,
          label: task.title,
          dueAt: task.dueAt!,
        })),
      ...plan.milestones
        .filter((milestone) => milestone.dueAt && !['COMPLETED', 'CANCELLED', 'WAIVED'].includes(milestone.status))
        .map((milestone) => ({
          id: `milestone:${milestone.id}`,
          source: 'MILESTONE' as const,
          sourceId: milestone.id,
          label: milestoneLabel(milestone.type, milestone.customLabel),
          dueAt: milestone.dueAt!,
        })),
    ]
      .sort((left, right) => left.dueAt.getTime() - right.dueAt.getTime())
      .filter((deadline, index, deadlines) => deadlines.findIndex((candidate) =>
        candidate.label === deadline.label && candidate.dueAt.getTime() === deadline.dueAt.getTime(),
      ) === index)
      .slice(0, 8);
    // B02 fix: the FULL, pre-cap non-terminal milestone set -- shared by
    // the legacy `milestones` field's own `.slice(0, 6)` below AND the new
    // `milestonesByLane`/`unmappedMilestones` fields, so a lane's reported
    // total/candidates are never understated by that unrelated cap (same
    // discipline as `blockersByLane` above).
    const nonTerminalMilestones = plan.milestones.filter((milestone) => !['CANCELLED', 'WAIVED'].includes(milestone.status)
      && (projection !== 'ASK' || milestone.status !== 'COMPLETED'));
    const completed = visibleTasks.filter((task) => task.status === 'COMPLETED').length;
    const total = visibleTasks.length;
    const documentStats = await documentVerificationStats({ propertyId: property.id, includeLegacy: true });
    const verifiedDocumentCount = documentStats.verified;
    const reviewPendingReports = property.inspectionReports.filter((report) => report.status === 'REVIEW_PENDING').length;
    const processingReports = property.inspectionReports.filter((report) => report.status === 'PROCESSING').length;
    const confirmedReports = property.inspectionReports.filter((report) => report.status === 'CONFIRMED').length;
    const inspectionState = reviewPendingReports > 0
      ? 'REVIEW_PENDING'
      : processingReports > 0
        ? 'PROCESSING'
        : confirmedReports > 0
          ? 'CONFIRMED'
          : 'NOT_STARTED';

    return BuyerClosingHomeResponseSchema.parse({
      presentationMode: 'BUYER_CLOSING',
      overview: {
        property: {
          id: property.id,
          address: property.address,
          city: property.city,
          state: property.state,
          zipCode: property.zipCode,
        },
        journey: {
          status: plan.status,
          stage: plan.stage,
          targetCloseDate: plan.targetCloseDate?.toISOString() ?? null,
          moveInDate: plan.moveInDate?.toISOString() ?? null,
          progress: {
            completed,
            total,
            percent: total === 0 ? 0 : Math.round((completed / total) * 100),
          },
        },
        personalization,
        nextAction: nextAction ? closingTaskSummary(nextAction) : null,
        nextActionGuidance: nextAction ? buyerNextActionGuidance(nextAction, property.id) : null,
        blockers: (projection === 'ASK' ? blockers : blockers.slice(0, 5)).map(closingTaskSummary),
        milestones: (projection === 'ASK' ? nonTerminalMilestones : nonTerminalMilestones.slice(0, 6)).map(closingMilestoneSummary),
        upcomingDeadlines: upcomingDeadlines.map((deadline) => ({
          ...deadline,
          dueAt: deadline.dueAt.toISOString(),
        })),
        // B02 fix: computed from the FULL `blockers` array above, before the
        // `.slice(0, 5)` cap on the legacy `blockers` field below -- a lane
        // filter reporting counts/candidates from an already-capped array
        // would understate "how many blocking tasks are in this lane"
        // whenever the top-5 cap excluded some of that lane's own items.
        blockersByLane: CLOSING_HOME_LANES.map((lane) => {
          const laneBlockers = blockers.filter((task) => lane.phases.includes(task.phase));
          return {
            key: lane.key,
            label: lane.label,
            total: laneBlockers.length,
            items: laneBlockers.slice(0, 20).map(closingTaskSummary),
          };
        }),
        // B02 milestone-filtering follow-up, per explicit user design
        // decision: BUYER_MILESTONE_TYPE_LANE maps each milestone to one
        // of the 4 lanes, or null when none applies (DAY_30/60/90, CUSTOM
        // -- see that map's own comment for why). unmappedMilestones is
        // that null bucket, kept separate rather than a 5th synthetic lane
        // key, since BuyerClosingHomeLaneKeySchema is shared with
        // readinessLanes above and has no such 5th value.
        milestonesByLane: CLOSING_HOME_LANES.map((lane) => {
          const laneMilestones = nonTerminalMilestones.filter((milestone) => BUYER_MILESTONE_TYPE_LANE[milestone.type] === lane.key);
          return {
            key: lane.key,
            label: lane.label,
            total: laneMilestones.length,
            items: laneMilestones.slice(0, 20).map(closingMilestoneSummary),
          };
        }),
        unmappedMilestones: nonTerminalMilestones
          .filter((milestone) => BUYER_MILESTONE_TYPE_LANE[milestone.type] === null)
          .slice(0, 20)
          .map(closingMilestoneSummary),
        readinessLanes: CLOSING_HOME_LANES.map((lane) => {
          const tasks = visibleTasks.filter((task) => lane.phases.includes(task.phase));
          return {
            key: lane.key,
            label: lane.label,
            completed: tasks.filter((task) => task.status === 'COMPLETED').length,
            total: tasks.length,
            blocked: tasks.filter((task) => task.status === 'BLOCKED' || task.blocking).length,
          };
        }),
        evidence: {
          inspectionState,
          inspectionReportCount: property.inspectionReports.length,
          openMaterialFindingCount: property.inspectionReports.reduce((count, report) => count + report.findings.length, 0),
          documentCount: documentStats.total,
          verifiedDocumentCount,
          documentsNeedingReviewCount: documentStats.total - verifiedDocumentCount,
        },
        people: {
          contactCount: plan.contacts.length,
          assignedTaskCount: visibleTasks.filter((task) => Boolean(task.assignedToUserId || task.assignedContactId)).length,
        },
        routes: {
          plan: `/dashboard/properties/${property.id}/buyer-plan`,
          documents: `/dashboard/properties/${property.id}/documents`,
          inspection: `/dashboard/properties/${property.id}/inspection-hub`,
          ask: `/dashboard/ask?propertyId=${encodeURIComponent(property.id)}`,
        },
      },
    });
  }

  /** Read-only, one-query core Buyer Plan workspace overview. */
  static async getPlanOverview(userId: string, propertyId: string) {
    const property = await prisma.property.findFirst({
      where: {
        id: propertyId,
        OR: [
          { homeownerProfile: { userId } },
          { householdMembers: { some: { userId } } },
        ],
      },
      select: {
        id: true,
        address: true,
        city: true,
        state: true,
        zipCode: true,
        homeownerProfile: { select: { userId: true } },
        householdMembers: {
          select: {
            userId: true,
            role: true,
            displayName: true,
            user: { select: { firstName: true, lastName: true } },
          },
          orderBy: [{ isPrimaryOwner: 'desc' }, { joinedAt: 'asc' }],
        },
        homeBuyerChecklist: {
          include: {
            tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
            milestones: { orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }] },
            contacts: { orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] },
          },
        },
        inspectionReports: {
          where: { status: { not: 'ARCHIVED' } },
          select: { status: true },
        },
      },
    });
    if (!property) throw new APIError('Property not found or user does not have access.', 404, 'PROPERTY_NOT_FOUND');
    const plan = property.homeBuyerChecklist;
    if (!plan) throw new Error('Buyer plan not found.');

    const member = property.householdMembers.find((candidate) => candidate.userId === userId);
    const accessRole = property.homeownerProfile.userId === userId ? 'OWNER' : member?.role ?? 'VIEWER';
    // "Make this plan fit my home" is a one-time gate before the phase-ordered
    // plan (FRD §9.2, §14.17.5), not a HomeBuyerTask itself, so Buyer Plan must
    // check it the same way getBuyerClosingHome does rather than let this
    // surface silently show a phase next action while the gate is still open.
    const propertyContext = await getPropertyContext(
      propertyId,
      { userId },
      { scopes: ['CORE', 'LOCATION', 'STRUCTURE', 'EXTERIOR', 'RESPONSIBILITY', 'SYSTEMS'] },
    );
    const composition = composeBuyerChecklist(propertyContext, plan.tasks.map((task) => ({
      actionKey: task.actionKey,
      applicability: task.applicability,
      generationVersion: task.generationVersion,
    })));
    const personalization = {
      setupStatus: composition.setupStatus,
      questionsRemaining: composition.questions.length,
    };
    const nextAction = plan.status === 'PAUSED' ? null : selectBuyerNextAction({
      tasks: plan.tasks,
      stage: plan.stage,
      milestones: plan.milestones,
      inspectionReportCount: property.inspectionReports.length,
    });
    const count = (status: HomeBuyerTaskStatus) => plan.tasks.filter((task) => task.status === status).length;
    const completed = count('COMPLETED');
    const total = plan.tasks.length;
    const assignedCount = new Map<string, number>();
    for (const task of plan.tasks) {
      if (task.assignedToUserId) assignedCount.set(task.assignedToUserId, (assignedCount.get(task.assignedToUserId) ?? 0) + 1);
    }
    const history = [
      ...plan.tasks.map((task) => ({
        id: `task:${task.id}`,
        kind: 'TASK' as const,
        label: task.title,
        status: task.status,
        occurredAt: task.updatedAt.toISOString(),
      })),
      ...plan.milestones.map((milestone) => ({
        id: `milestone:${milestone.id}`,
        kind: 'MILESTONE' as const,
        label: milestoneLabel(milestone.type, milestone.customLabel),
        status: milestone.status,
        occurredAt: milestone.updatedAt.toISOString(),
      })),
    ].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)).slice(0, 12);

    return BuyerPlanOverviewSchema.parse({
      property: {
        id: property.id,
        address: property.address,
        city: property.city,
        state: property.state,
        zipCode: property.zipCode,
      },
      accessRole,
      plan: {
        id: plan.id,
        propertyId: plan.propertyId,
        status: plan.status,
        stage: plan.stage,
        planStartDate: plan.planStartDate.toISOString(),
        targetCloseDate: plan.targetCloseDate?.toISOString() ?? null,
        moveInDate: plan.moveInDate?.toISOString() ?? null,
        ownershipStartedAt: plan.ownershipStartedAt?.toISOString() ?? null,
        pausedAt: plan.pausedAt?.toISOString() ?? null,
        cancelledAt: plan.cancelledAt?.toISOString() ?? null,
        cancellationReason: plan.cancellationReason,
        generationVersion: plan.generationVersion,
        handoffCompletedAt: plan.handoffCompletedAt?.toISOString() ?? null,
      },
      tasks: plan.tasks.map(task => planOverviewTask(this.visibleTask(task, accessRole === 'OWNER'))),
      milestones: plan.milestones.map((milestone) => ({
        id: milestone.id,
        milestoneKey: milestone.milestoneKey,
        type: milestone.type,
        label: milestoneLabel(milestone.type, milestone.customLabel),
        status: milestone.status,
        dueAt: milestone.dueAt?.toISOString() ?? null,
      })),
      contacts: plan.contacts.map((contact) => ({
        id: contact.id,
        role: contact.role,
        name: contact.name,
        company: contact.company,
        email: contact.email,
        phone: contact.phone,
        notes: contact.notes,
      })),
      summary: {
        total,
        pending: count('PENDING'),
        inProgress: count('IN_PROGRESS'),
        blocked: count('BLOCKED'),
        completed,
        notNeeded: count('NOT_NEEDED'),
        cancelled: count('CANCELLED'),
        progressPercent: total === 0 ? 0 : Math.round((completed / total) * 100),
      },
      personalization,
      nextAction: nextAction ? planOverviewTask(this.visibleTask(nextAction, accessRole === 'OWNER')) : null,
      nextActionGuidance: nextAction ? buyerNextActionGuidance(this.visibleTask(nextAction, accessRole === 'OWNER'), property.id) : null,
      workload: property.householdMembers.map((householdMember) => ({
        userId: householdMember.userId,
        displayName: householdMember.displayName,
        firstName: householdMember.user.firstName,
        lastName: householdMember.user.lastName,
        role: householdMember.role,
        assignedTaskCount: assignedCount.get(householdMember.userId) ?? 0,
      })),
      history,
    });
  }

  static async getOrCreateChecklist(userId: string, propertyId: string) {
    const property = await this.assertAccess(userId, propertyId);
    const existing = await prisma.homeBuyerChecklist.findUnique({
      where: { propertyId },
      include: { tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] } },
    });
    if (existing) return existing;

    return this.createChecklistWithDefaults(propertyId, userId, property.onboarding?.ownershipState);
  }

  static async getChecklist(userId: string, propertyId: string) {
    const { accessRole } = await this.assertAccess(userId, propertyId, 'VIEWER');
    const checklist = await prisma.homeBuyerChecklist.findUnique({
      where: { propertyId },
      include: {
        tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] },
        milestones: { orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }] },
        contacts: { orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] },
      },
    });
    if (!checklist) throw new Error('Buyer plan not found.');
    return { ...checklist,
      milestones: accessRole === 'OWNER' ? checklist.milestones : checklist.milestones.map(row => ({ ...row, notes: null })),
      tasks: checklist.tasks.map(task => this.visibleTask(task, accessRole === 'OWNER')) };
  }

  /** Read-only applicability evaluation and exact before/after checklist delta. */
  static async previewChecklistComposition(userId: string, propertyId: string) {
    const checklist = await this.getChecklist(userId, propertyId);
    const context = await getPropertyContext(
      propertyId,
      { userId },
      { scopes: ['CORE', 'LOCATION', 'STRUCTURE', 'EXTERIOR', 'RESPONSIBILITY', 'SYSTEMS'] },
    );
    return composeBuyerChecklist(context, checklist.tasks.map((task) => ({
      actionKey: task.actionKey,
      applicability: task.applicability,
      generationVersion: task.generationVersion,
    })));
  }

  /** Apply a preview without resetting completion, evidence, assignments, notes, or user edits. */
  static async applyChecklistComposition(userId: string, propertyId: string) {
    await this.assertAccess(userId, propertyId, 'CONTRIBUTOR');
    const checklist = await this.getChecklist(userId, propertyId);
    if (checklist.status !== 'ACTIVE') throw new APIError('This purchase is read-only.', 409, 'BUYER_PLAN_LOCKED');
    const composition = await this.previewChecklistComposition(userId, propertyId);
    const existingByActionKey = new Map(checklist.tasks.map((task) => [task.actionKey, task]));

    await prisma.$transaction(async (tx) => {
      for (const [index, item] of composition.items.entries()) {
        const existing = existingByActionKey.get(item.actionKey);
        const applicabilityData = {
          applicability: item.applicability.result,
          applicabilityRuleKey: item.ruleKey,
          applicabilityReasonCodes: item.applicability.reasonCodes,
          applicabilityUsedFactKeys: item.applicability.usedFactKeys,
          applicabilityMissingFactKeys: item.applicability.missingFactKeys,
          applicabilityConflictedFactKeys: item.applicability.conflictedFactKeys,
          applicabilityBasisHash: item.applicability.basisHash,
          applicabilityEvaluatedAt: new Date(item.applicability.evaluatedAt),
        } as const;

        // A user-confirmed not-applicable decision outranks later template
        // evaluation until the user explicitly changes that decision.
        if (existing?.userEditedAt && existing.applicability === 'NOT_APPLICABLE') {
          continue;
        }

        if (item.applicability.result !== 'APPLICABLE') {
          if (existing?.generationVersion?.startsWith('buyer-phase-checklists-')) {
            await tx.homeBuyerTask.update({ where: { id: existing.id }, data: applicabilityData });
          }
          continue;
        }

        if (!existing) {
          const anchor = taskAnchorForEntry(item.phase, checklist);
          await tx.homeBuyerTask.create({
            data: {
              checklistId: checklist.id,
              actionKey: item.actionKey,
              templateKey: item.templateKey,
              templateVersion: item.templateVersion,
              generatedBy: 'SYSTEM_TEMPLATE',
              generationVersion: BUYER_PHASE_CHECKLIST_TEMPLATE_VERSION,
              title: item.title,
              description: item.description,
              whyMatters: item.whyMatters,
              completionCriteria: item.completionCriteria,
              blockedGuidance: item.blockedGuidance,
              phase: item.phase,
              priority: item.priority,
              taskType: item.taskType,
              checklistSection: item.checklistSection,
              evidenceRequirement: item.evidenceRequirement,
              required: item.required,
              blocking: item.blocking,
              dueAt: item.anchorOffsetDays === null ? null : offsetDate(anchor, item.anchorOffsetDays),
              anchorOffsetDays: item.anchorOffsetDays,
              assignedToUserId: userId,
              sourceType: 'SYSTEM',
              sortOrder: index + 1,
              ...applicabilityData,
            },
          });
          continue;
        }

        const preservesUserWork = Boolean(
          existing.userEditedAt
          || ['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(existing.status)
          || existing.completionEvidenceJson
          || existing.notes,
        );
        const anchor = taskAnchorForEntry(item.phase, checklist);
        await tx.homeBuyerTask.update({
          where: { id: existing.id },
          data: {
            ...applicabilityData,
            templateKey: item.templateKey,
            templateVersion: item.templateVersion,
            generationVersion: BUYER_PHASE_CHECKLIST_TEMPLATE_VERSION,
            generatedBy: existing.generatedBy ?? 'SYSTEM_TEMPLATE',
            ...(preservesUserWork ? {} : {
              title: item.title,
              description: item.description,
              whyMatters: item.whyMatters,
              completionCriteria: item.completionCriteria,
              blockedGuidance: item.blockedGuidance,
              phase: item.phase,
              priority: item.priority,
              taskType: item.taskType,
              checklistSection: item.checklistSection,
              evidenceRequirement: item.evidenceRequirement,
              required: item.required,
              blocking: item.blocking,
              anchorOffsetDays: item.anchorOffsetDays,
              dueAt: item.anchorOffsetDays === null ? null : offsetDate(anchor, item.anchorOffsetDays),
            }),
          },
        });
      }
      await tx.homeBuyerChecklist.update({
        where: { id: checklist.id },
        data: { generationVersion: BUYER_PHASE_CHECKLIST_TEMPLATE_VERSION },
      });
    });

    return {
      ...composition,
      applied: true as const,
      checklist: await this.getChecklist(userId, propertyId),
    };
  }

  static async initializeFromEntryContext(
    userId: string,
    propertyId: string,
    input: BuyerEntryPlanInput,
  ) {
    const plan = await this.getOrCreateChecklist(userId, propertyId);
    const targetCloseDate = input.targetCloseDate ? new Date(input.targetCloseDate) : null;
    const moveInDate = input.moveInDate ? new Date(input.moveInDate) : null;
    const stage = entryStage(input);
    const now = new Date();
    const inspectionMilestoneStatus = input.inspectionStatus === 'REVIEWED'
      ? 'COMPLETED'
      : input.inspectionStatus === 'NOT_SCHEDULED'
        ? 'NOT_STARTED'
        : 'IN_PROGRESS';

    await prisma.$transaction(async (tx) => {
      const checklist = await tx.homeBuyerChecklist.update({
        where: { id: plan.id },
        data: {
          stage,
          targetCloseDate,
          moveInDate,
          lastStageChangedAt: plan.stage === stage ? plan.lastStageChangedAt : now,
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
        const anchor = taskAnchorForEntry(task.phase, checklist);
        await tx.homeBuyerTask.update({
          where: { id: task.id },
          data: { dueAt: offsetDate(anchor, task.anchorOffsetDays ?? 0) },
        });
      }

      await tx.buyerJourneyMilestone.upsert({
        where: {
          checklistId_milestoneKey: {
            checklistId: plan.id,
            milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION,
          },
        },
        create: {
          checklistId: plan.id,
          milestoneKey: BUYER_MILESTONE_KEYS.INSPECTION,
          type: 'INSPECTION',
          status: inspectionMilestoneStatus,
          completedAt: inspectionMilestoneStatus === 'COMPLETED' ? now : null,
          sourceType: 'USER_ONBOARDING',
          confidence: 1,
        },
        update: {
          status: inspectionMilestoneStatus,
          completedAt: inspectionMilestoneStatus === 'COMPLETED' ? now : null,
          sourceType: 'USER_ONBOARDING',
          confidence: 1,
        },
      });

      await tx.buyerJourneyMilestone.upsert({
        where: {
          checklistId_milestoneKey: {
            checklistId: plan.id,
            milestoneKey: BUYER_MILESTONE_KEYS.CLOSING,
          },
        },
        create: {
          checklistId: plan.id,
          milestoneKey: BUYER_MILESTONE_KEYS.CLOSING,
          type: 'CLOSING',
          dueAt: targetCloseDate,
          sourceType: 'USER_ONBOARDING',
          confidence: targetCloseDate ? 1 : null,
        },
        update: {
          dueAt: targetCloseDate,
          sourceType: 'USER_ONBOARDING',
          confidence: targetCloseDate ? 1 : null,
        },
      });

      if (moveInDate) {
        await tx.buyerJourneyMilestone.upsert({
          where: {
            checklistId_milestoneKey: {
              checklistId: plan.id,
              milestoneKey: BUYER_MILESTONE_KEYS.MOVE_IN,
            },
          },
          create: {
            checklistId: plan.id,
            milestoneKey: BUYER_MILESTONE_KEYS.MOVE_IN,
            type: 'MOVE_IN',
            dueAt: moveInDate,
            sourceType: 'USER_ONBOARDING',
            confidence: 1,
          },
          update: {
            dueAt: moveInDate,
            sourceType: 'USER_ONBOARDING',
            confidence: 1,
          },
        });
      }

      const completedMilestone = input.purchaseStage === 'UNDER_CONTRACT'
        ? { key: BUYER_MILESTONE_KEYS.CONTRACT_ACCEPTED, type: 'CONTRACT_ACCEPTED' as const }
        : input.purchaseStage === 'OFFER_MADE'
          ? { key: BUYER_MILESTONE_KEYS.OFFER_SUBMITTED, type: 'OFFER_SUBMITTED' as const }
          : null;
      if (completedMilestone) {
        await tx.buyerJourneyMilestone.upsert({
          where: {
            checklistId_milestoneKey: {
              checklistId: plan.id,
              milestoneKey: completedMilestone.key,
            },
          },
          create: {
            checklistId: plan.id,
            milestoneKey: completedMilestone.key,
            type: completedMilestone.type,
            status: 'COMPLETED',
            completedAt: now,
            sourceType: 'USER_ONBOARDING',
            confidence: 1,
          },
          update: {
            status: 'COMPLETED',
            completedAt: now,
            sourceType: 'USER_ONBOARDING',
            confidence: 1,
          },
        });
      }
    });

    return this.getChecklist(userId, propertyId);
  }

  private static async createChecklistWithDefaults(
    propertyId: string,
    ownerUserId: string,
    ownershipState?: string | null,
  ) {
    const now = new Date();
    const defaults = [
      [BUYER_ACTION_KEYS.INSPECTION_IMPORT, 'Import inspection report', 'Bring inspection findings into the property record for review.', 'DUE_DILIGENCE', 'NOW', -21, ServiceCategory.INSPECTION],
      [BUYER_ACTION_KEYS.INSPECTION_VERIFY, 'Verify material inspection findings', 'Confirm safety and major findings before deciding what belongs in negotiation or ownership.', 'DUE_DILIGENCE', 'NOW', -14, null],
      [BUYER_ACTION_KEYS.NEGOTIATION_SEPARATE, 'Separate pre-close negotiation from ownership work', 'Record which findings are resolved by the seller and which transfer into your ownership plan.', 'DUE_DILIGENCE', 'SOON', -10, ServiceCategory.ATTORNEY],
      [BUYER_ACTION_KEYS.COVERAGE_BIND, 'Confirm homeowners coverage', 'Bind coverage and store the policy before ownership begins.', 'CLOSING_PREP', 'NOW', -5, ServiceCategory.INSURANCE],
      [BUYER_ACTION_KEYS.CLOSING_DOCUMENTS, 'Store closing, disclosure, and warranty documents', 'Keep the durable source documents attached to this property.', 'CLOSING_PREP', 'SOON', 0, null],
      [BUYER_ACTION_KEYS.SAFETY_ACCESS, 'Secure access and verify life-safety basics', 'Rekey locks and verify smoke and carbon-monoxide protection.', 'FIRST_30_DAYS', 'NOW', 2, ServiceCategory.LOCKSMITH],
      [BUYER_ACTION_KEYS.UTILITIES_SETUP, 'Confirm utilities and essential services', 'Verify power, water, gas, waste, internet, and emergency shutoff access.', 'FIRST_30_DAYS', 'NOW', 3, null],
      [BUYER_ACTION_KEYS.INSPECTION_REPAIR_JOURNEYS, 'Start repair journeys for material findings', 'Turn each accepted major or safety finding into a scoped, traceable repair journey.', 'FIRST_30_DAYS', 'SOON', 10, null],
      [BUYER_ACTION_KEYS.HOUSEHOLD_RESPONSIBILITY, 'Assign household responsibilities', 'Choose owners for recurring care, documents, coverage, and urgent home decisions.', 'FIRST_30_DAYS', 'PLAN', 21, null],
      [BUYER_ACTION_KEYS.SYSTEMS_BASELINE, 'Build home systems baseline', 'Capture age, condition, warranty, and maintenance context for major systems.', 'DAYS_31_TO_90', 'PLAN', 45, ServiceCategory.HVAC],
      [BUYER_ACTION_KEYS.MAINTENANCE_FIRST_CYCLE, 'Schedule the first maintenance cycle', 'Prioritize seasonal and preventive work using verified property context.', 'DAYS_31_TO_90', 'PLAN', 60, null],
      [BUYER_ACTION_KEYS.RECURRING_HANDOFF, 'Review the recurring Home plan', 'Confirm unresolved work, owners, timing, and the next normal Home feed actions.', 'RECURRING_HOME', 'CONSIDER', 90, null],
    ] as const;

    return prisma.homeBuyerChecklist.create({
      data: {
        propertyId,
        planStartDate: now,
        stage: ownershipState === 'UNDER_CONTRACT'
          ? 'DUE_DILIGENCE'
          : ownershipState === 'RECENT_OWNER'
            ? 'FIRST_30_DAYS'
            : 'EXPLORING',
        lastStageChangedAt: now,
        generationVersion: BUYER_CHECKLIST_TEMPLATE_VERSION,
        tasks: {
          create: defaults.map(([actionKey, title, description, phase, priority, days, serviceCategory], index) => ({
            actionKey,
            templateKey: actionKey,
            templateVersion: BUYER_CHECKLIST_TEMPLATE_VERSION,
            generatedBy: 'SYSTEM_TEMPLATE',
            generationVersion: BUYER_CHECKLIST_TEMPLATE_VERSION,
            title,
            description,
            phase,
            priority,
            dueAt: offsetDate(now, days),
            anchorOffsetDays: days,
            serviceCategory,
            assignedToUserId: ownerUserId,
            sourceType: 'SYSTEM',
            sortOrder: index + 1,
          })),
        },
      },
      include: { tasks: { orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }] } },
    });
  }

  static async getTasks(userId: string, propertyId: string) {
    const checklist = await this.getChecklist(userId, propertyId);
    return checklist.tasks.map(task => ({ ...task, planStatus: checklist.status }));
  }

  static async getTask(
    userId: string,
    propertyId: string,
    taskId: string,
    minimum: 'VIEWER' | 'CONTRIBUTOR' = 'VIEWER',
  ) {
    const { accessRole } = await this.assertAccess(userId, propertyId, minimum);
    const task = await prisma.homeBuyerTask.findFirst({
      where: { id: taskId, checklist: { propertyId } },
      include: { assignedTo: { select: { firstName: true, lastName: true } }, booking: true, checklist: { select: { status: true } } },
    });
    if (!task) throw new APIError('Task not found or user does not have access.', 404, 'TASK_NOT_FOUND');
    const { checklist, ...record } = task;
    if (minimum === 'CONTRIBUTOR' && checklist.status !== 'ACTIVE') {
      throw new APIError('This purchase is read-only. Resume a paused purchase before editing.', 409, 'BUYER_PLAN_LOCKED');
    }
    return { ...this.visibleTask(record, accessRole === 'OWNER'), editable: checklist.status === 'ACTIVE' && accessRole !== 'VIEWER' };
  }

  static async updateTaskStatus(userId: string, propertyId: string, taskId: string, status: HomeBuyerTaskStatus): Promise<HomeBuyerTask> {
    await this.getTask(userId, propertyId, taskId, 'CONTRIBUTOR');
    return prisma.homeBuyerTask.update({
      where: { id: taskId, checklist: { propertyId, status: 'ACTIVE' } },
      data: {
        status,
        userEditedAt: new Date(),
        completedAt: status === 'COMPLETED' ? new Date() : null,
        completedByUserId: status === 'COMPLETED' ? userId : null,
        completionMethod: status === 'COMPLETED' ? 'USER_ATTESTATION' : null,
        completionEvidenceJson: status === 'COMPLETED'
          ? { proofType: 'USER_ATTESTATION', confirmedByUserId: userId, confirmedAt: new Date().toISOString() }
          : Prisma.JsonNull,
      },
    });
  }

  static async updateTask(userId: string, propertyId: string, taskId: string, data: Partial<TaskInput> & {
    status?: HomeBuyerTaskStatus;
    frequency?: RecurrenceFrequency | null;
    estimatedCostCents?: number | null;
  }): Promise<HomeBuyerTask> {
    await this.getTask(userId, propertyId, taskId, 'CONTRIBUTOR');
    if (data.serviceCategory) await this.validateServiceCategory(data.serviceCategory);
    if (data.assignedToUserId) {
      const member = await prisma.householdMember.findUnique({
        where: { propertyId_userId: { propertyId, userId: data.assignedToUserId } },
        select: { id: true },
      });
      const owner = member ? null : await prisma.property.findFirst({
        where: { id: propertyId, homeownerProfile: { userId: data.assignedToUserId } },
        select: { id: true },
      });
      if (!member && !owner) throw new Error('Assigned user is not a member of this property household.');
    }
    return prisma.homeBuyerTask.update({
      where: { id: taskId, checklist: { propertyId, status: 'ACTIVE' } },
      data: {
        ...data,
        userEditedAt: new Date(),
        dueAt: data.dueAt === undefined ? undefined : data.dueAt === null ? null : new Date(data.dueAt),
        completedAt: data.status === undefined ? undefined : data.status === 'COMPLETED' ? new Date() : null,
        completedByUserId: data.status === undefined ? undefined : data.status === 'COMPLETED' ? userId : null,
        completionMethod: data.status === undefined ? undefined : data.status === 'COMPLETED' ? 'USER_ATTESTATION' : null,
        completionEvidenceJson: data.completionEvidenceJson === null
          ? Prisma.JsonNull
          : data.completionEvidenceJson as Prisma.InputJsonValue | undefined
            ?? (data.status === 'COMPLETED'
              ? { proofType: 'USER_ATTESTATION', confirmedByUserId: userId, confirmedAt: new Date().toISOString() }
              : undefined),
      },
    });
  }

  static async createTask(userId: string, propertyId: string, data: TaskInput): Promise<HomeBuyerTask> {
    const checklist = await this.getOrCreateChecklist(userId, propertyId);
    if (checklist.status !== 'ACTIVE') throw new APIError('This purchase is read-only.', 409, 'BUYER_PLAN_LOCKED');
    if (data.serviceCategory) await this.validateServiceCategory(data.serviceCategory);
    const maxTask = await prisma.homeBuyerTask.findFirst({
      where: { checklistId: checklist.id }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true },
    });
    return prisma.homeBuyerTask.create({
      data: {
        checklist: { connect: { id: checklist.id, status: 'ACTIVE' } },
        title: data.title,
        description: data.description ?? null,
        actionKey: data.actionKey ?? customActionKey(data.title),
        phase: data.phase ?? 'FIRST_30_DAYS',
        priority: data.priority ?? 'PLAN',
        dueAt: data.dueAt ? new Date(data.dueAt) : null,
        anchorOffsetDays: null,
        serviceCategory: data.serviceCategory ?? null,
        assignedTo: { connect: { id: data.assignedToUserId ?? userId } },
        sourceType: data.sourceType ?? 'USER',
        sourceEntityType: data.sourceEntityType ?? null,
        sourceEntityId: data.sourceEntityId ?? null,
        guidanceJourneyId: data.guidanceJourneyId ?? null,
        homeActionKey: data.homeActionKey ?? null,
        sortOrder: (maxTask?.sortOrder ?? 0) + 1,
      },
    });
  }

  static async deleteTask(userId: string, propertyId: string, taskId: string): Promise<void> {
    const task = await this.getTask(userId, propertyId, taskId, 'CONTRIBUTOR');
    if (task.sourceType === 'SYSTEM') throw new Error('Default plan tasks cannot be deleted; mark them not needed instead.');
    await prisma.homeBuyerTask.delete({ where: { id: taskId, checklist: { propertyId, status: 'ACTIVE' } } });
  }

  static async linkToBooking(userId: string, propertyId: string, taskId: string, bookingId: string): Promise<HomeBuyerTask> {
    await this.getTask(userId, propertyId, taskId, 'CONTRIBUTOR');
    const booking = await prisma.booking.findFirst({ where: { id: bookingId, homeownerId: userId } });
    if (!booking) throw new Error('Booking not found or user does not have access.');
    return prisma.homeBuyerTask.update({ where: { id: taskId, checklist: { propertyId, status: 'ACTIVE' } }, data: { bookingId } });
  }

  private static async validateServiceCategory(category: ServiceCategory): Promise<void> {
    const config = await prisma.serviceCategoryConfig.findUnique({ where: { category } });
    if (!config || !config.isActive || !config.availableForHomeBuyer) {
      throw new Error(`Service category '${category}' is not available for buyer acquisition plans.`);
    }
  }

  static async getTaskStats(userId: string, propertyId: string) {
    const checklist = await this.getChecklist(userId, propertyId);
    const counts = await prisma.homeBuyerTask.groupBy({ by: ['status'], where: { checklistId: checklist.id }, _count: true });
    const count = (status: HomeBuyerTaskStatus) => counts.find((item) => item.status === status)?._count ?? 0;
    const total = checklist.tasks.length;
    const completed = count('COMPLETED');
    const progressPercentage = total ? Math.round((completed / total) * 100) : 0;
    return {
      total,
      completed,
      pending: count('PENDING'),
      inProgress: count('IN_PROGRESS'),
      blocked: count('BLOCKED'),
      notNeeded: count('NOT_NEEDED'),
      cancelled: count('CANCELLED'),
      progress: progressPercentage,
      progressPercentage,
    };
  }

  static async getImportReadiness(userId: string, propertyId: string) {
    await this.assertAccess(userId, propertyId, 'VIEWER');
    const [reportGroups, materialFindings, documentStats] = await Promise.all([
      prisma.inspectionReport.groupBy({ by: ['status'], where: { propertyId }, _count: true }),
      prisma.inspectionFinding.count({ where: { propertyId, status: 'OPEN', severity: { in: ['SAFETY', 'MAJOR'] } } }),
      // Documents on file and verified, from Home Records and the transitional legacy vault.
      documentVerificationStats({ propertyId, includeLegacy: true }),
    ]);
    const reportCount = (status: string) => reportGroups.find((item) => item.status === status)?._count ?? 0;
    const reportTotal = reportGroups.reduce((sum, item) => sum + item._count, 0);
    const documentTotal = documentStats.total;
    const verified = documentStats.verified;
    const reviewPending = reportCount('REVIEW_PENDING');
    const confirmed = reportCount('CONFIRMED');
    const nextRecommendedStep = reportTotal === 0 ? 'IMPORT_INSPECTION'
      : reviewPending > 0 ? 'REVIEW_EXTRACTION'
      : materialFindings > 0 ? 'VERIFY_MATERIAL_FINDINGS'
      : documentTotal > verified ? 'VERIFY_DOCUMENTS'
      : 'BUILD_90_DAY_PLAN';
    return BuyerImportReadinessSchema.parse({
      propertyId,
      inspectionReports: { total: reportTotal, reviewPending, confirmed, openMaterialFindings: materialFindings },
      documents: { total: documentTotal, verified, unverified: documentTotal - verified },
      nextRecommendedStep,
    });
  }
}
