// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { type AskCaptureRequest, type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { guidanceJourneyService } from '../../guidanceEngine/guidanceJourney.service';
import { getProtectionContextDecisions } from '../../protection/context';
import { titleCase } from '../askFormatting';
import { guidanceBookingGuardService } from '../../guidanceEngine/guidanceBookingGuard.service';
import { mapGuidanceEvidence, mapGuidanceJourney, mapGuidanceStep } from '../../guidanceEngine/guidanceMapper';
import { askGuidanceStepMode } from '../askGuidanceStepHandlers';
import { HouseholdRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { registerConfirmCapabilityHandler, type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { guidanceStepResolverService } from '../../guidanceEngine/guidanceStepResolver.service';
import { HIDDEN_STEP_REASON_CODES, getStepSkipPolicy } from '../../guidanceEngine/guidanceTemplateRegistry';
import { getGuidanceModels } from '../../guidanceEngine/guidanceTypes';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { classifyGuidanceContextKey, reportUnclassifiedGuidanceContextKey } from '../askGuidanceContextKeys';
import {
  GUIDANCE_DISMISS_REASONS, GUIDANCE_JOURNEY_DISMISS_REASON_CAPTURE_KEY, GUIDANCE_JOURNEY_RESTORE_ACTION_ID, GUIDANCE_JOURNEY_RESTORE_MESSAGE, GuidanceDismissReasonAnswerSchema,
  dismissalReasonText,
} from '../support/guidanceJourneyRestore';

// Guidance Overview capability-card slice (FRD v1.65, product option A): reads guidanceJourneyService.getPropertyGuidance
// and then drops journeys whose primary signal the protection-context reconciliation suppresses -- what
// GET /properties/:id/guidance does for the Guidance Overview page (the route also emits TOOL_USED analytics, which Ask
// does not). Dismissed journeys are hidden, as the page's hook hides them. The read runs the same self-healing
// reconciliation the page GET runs, and never asks for AI advice. The page's landing view shows at most three journeys
// already under way; Ask lists every surfaced one, grouped by the page's urgency labels. This list is read-only; starting
// a journey is GUIDANCE_JOURNEY_CREATE, and skipping a step / dismissing a journey (Phase 3 of the journey continuation
// design) are GUIDANCE_STEP_SKIP / GUIDANCE_JOURNEY_DISMISS, confirmation-gated and reached from the continuation view.
type GuidancePayload = Awaited<ReturnType<typeof guidanceJourneyService.getPropertyGuidance>>;
// The page's own labels: GuidanceActionCard urgency, guidanceDisplay buildJourneyTitle / formatReadinessLabel, and
// Guidance Overview's DOMAIN_FOCUS_LABELS for a journey with no linked item.
const GUIDANCE_PRIORITY_GROUPS = [['IMMEDIATE', 'Act now'], ['UPCOMING', 'Upcoming'], ['OPTIMIZATION', 'When ready']] as const;
const GUIDANCE_FAMILY_TITLES: Record<string, string> = {
  cost_of_inaction_risk: 'Cost of Waiting', financial_exposure: 'Out-of-Pocket Exposure', coverage_gap: 'Coverage Gap',
  coverage_lapse_detected: 'Coverage Lapsing Soon', lifecycle_end_or_past_life: 'Aging System', maintenance_failure_risk: 'Maintenance Issue',
  inspection_followup_needed: 'Inspection Follow-up', recall_detected: 'Safety Recall', freeze_risk: 'Freeze Risk', flood_risk: 'Flood Risk',
  heat_risk: 'Heat Risk', hurricane_risk: 'Storm Risk', wind_risk: 'Wind Risk', wildfire_risk: 'Wildfire Risk',
  energy_inefficiency_detected: 'Energy Inefficiency', high_utility_cost: 'High Utility Cost', permit_required: 'Permit Required',
  hoa_violation_detected: 'HOA Violation', safety_inspection_due: 'Safety Inspection Due',
};
const GUIDANCE_DOMAIN_FOCUS_LABELS: Record<string, string> = {
  ASSET_LIFECYCLE: 'Aging home system', MAINTENANCE: 'Home maintenance issue', SAFETY: 'Home safety issue', INSURANCE: 'Coverage decision',
  FINANCIAL: 'Home expense planning', COMPLIANCE: 'Compliance issue', WEATHER: 'Weather readiness issue', ENERGY: 'Energy cost issue', OTHER: 'Home issue',
};
const GUIDANCE_READINESS_LABELS: Record<string, string> = { NOT_READY: 'Blocked', NEEDS_CONTEXT: 'Needs info', READY: 'Ready', TRACKING_ONLY: 'Monitoring' };

/** The declared action on an empty journeys list. It starts the existing GUIDANCE_JOURNEY_CREATE, which asks which recorded item or approved service the plan covers and confirms before anything is created. */
export const GUIDANCE_START_ACTION = { id: 'start-guided-plan', label: 'Start a guided plan', message: 'Start a guided plan.' } as const;

export function guidanceJourneysFromView(payload: Pick<GuidancePayload, 'journeys' | 'next'>, suppressedSignalIds: ReadonlySet<string>, propertyId: string, canStart = false, recentlyDismissed: any[] = []): AskOperationResult {
  // Starting a journey is the existing confirmation-gated GUIDANCE_JOURNEY_CREATE; it asks which recorded item or service the plan should cover. A viewer is offered nothing.
  const startActions = canStart ? [{ id: GUIDANCE_START_ACTION.id, label: GUIDANCE_START_ACTION.label, interactionType: 'START_WORKFLOW' as const, message: GUIDANCE_START_ACTION.message, operationId: 'GUIDANCE_JOURNEY_CREATE', style: 'PRIMARY' as const }] : [];
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'guidance-journeys-boundary', title: 'Guidance, not a professional assessment',
    body: 'Each guide is a suggested path built from what is recorded for this home. A professional should confirm anything safety-related.',
    severity: 'INFO', suggestions: [],
  };
  const journeys = (payload.journeys as any[]).filter((journey) => journey.status !== 'DISMISSED' && !suppressedSignalIds.has(journey.primarySignalId));
  // Set-aside journeys can be brought back (FRD v1.462): the most recent few, to a contributor or owner only, each with its own declared action.
  const setAside: AskPresentationBlock[] = canStart && recentlyDismissed.length ? [{
    type: 'GROUPED_LIST', filters: [], id: 'guidance-journeys-set-aside', title: 'Set aside recently',
    description: 'You dismissed these. Bringing one back returns it to where it was, with its steps and history.',
    sections: [{ id: 'guidance-journeys-dismissed', title: 'Dismissed', count: recentlyDismissed.length, items: recentlyDismissed.map((journey) => ({
      id: journey.id, title: journeyTitleFor(journey),
      description: journey.dismissedAt ? `Dismissed ${new Date(journey.dismissedAt).toISOString().slice(0, 10)}` : 'Dismissed',
      meta: journey.dismissedReason ? [`Reason: ${journey.dismissedReason}`] : [], status: null, href: null, entityType: 'GUIDANCE_JOURNEY',
      // A row action that writes is a MUTATE_RECORD, as on the other lists.
      actions: [{ ...restoreJourneyAction(journey.id), label: 'Bring back', interactionType: 'MUTATE_RECORD' as const }],
    })) }],
    actions: [],
  }] : [];
  if (!journeys.length) {
    return {
      status: 'ANSWERED', reasonCode: 'GUIDANCE_JOURNEYS_EMPTY',
      blocks: [{
        type: 'SUMMARY', id: 'guidance-journeys-summary', title: 'No guides in progress',
        body: canStart
          ? 'A guide walks through a home issue step by step, such as an aging system, a coverage gap or an inspection follow-up. Start one and say which recorded item or service it should cover; nothing is started until you confirm.'
          : 'A guide walks through a home issue step by step, such as an aging system, a coverage gap or an inspection follow-up. None is in progress, and a contributor or owner of this home can start one.',
        tone: 'DEFAULT', actions: startActions,
      }, ...setAside, boundary],
      suggestions: [],
    };
  }
  const nextByJourney = new Map((payload.next as any[]).map((next) => [next.journeyId, next]));
  const rows = journeys.map((journey) => {
    const next = nextByJourney.get(journey.id) ?? null;
    const { progress } = mapGuidanceJourney(journey);
    const family = String(journey.primarySignal?.signalIntentFamily ?? '').toLowerCase();
    const title = GUIDANCE_FAMILY_TITLES[family]
      ?? (journey.primarySignal?.signalIntentFamily ? titleCase(journey.primarySignal.signalIntentFamily) : `${titleCase(journey.issueDomain)} Action Plan`);
    const nextStepLabel = next?.nextStep?.label?.trim() || journey.nextStepLabel?.trim() || null;
    const blockedReason = next?.blockedReason ?? null;
    const group = next?.priorityGroup ?? journey.priorityGroup ?? 'UPCOMING';
    return {
      group, blocked: Boolean(blockedReason),
      item: {
        id: journey.id,
        title: journey.inventoryItem?.name?.trim() || GUIDANCE_DOMAIN_FOCUS_LABELS[journey.issueDomain] || titleCase(journey.issueDomain),
        description: `${title} · ${progress.completedCount} of ${progress.totalCount} steps done`,
        meta: [
          nextStepLabel ? `Next: ${nextStepLabel}` : null,
          blockedReason ? `Blocked: ${blockedReason}` : null,
          journey.isLowContext ? 'More home details would sharpen this' : null,
          journey.status === 'NOT_STARTED' ? 'Not started' : null,
        ].filter((value): value is string => Boolean(value)),
        status: GUIDANCE_READINESS_LABELS[journey.executionReadiness] ?? 'Updating',
        href: null,
        // Guided journey continuation Phase 1: the read of this one journey stays in Ask (it completes nothing).
        entityType: 'GUIDANCE_JOURNEY',
        actions: [{
          id: 'continue-guided-journey', label: 'Open journey', message: 'Continue this guided journey.', style: 'SECONDARY' as const,
          interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'GUIDANCE_JOURNEY_CONTINUE',
        }],
      },
    };
  });
  const actNow = rows.filter((row) => row.group === 'IMMEDIATE').length;
  const blocked = rows.filter((row) => row.blocked).length;
  const sections = GUIDANCE_PRIORITY_GROUPS
    .map(([key, label]) => ({ key, label, items: rows.filter((row) => row.group === key).map((row) => row.item) }))
    .filter((section) => section.items.length > 0)
    .map((section) => ({ id: `guidance-journeys-${section.key.toLowerCase()}`, title: section.label, count: section.items.length, items: section.items }));
  return {
    status: 'ANSWERED', reasonCode: 'GUIDANCE_JOURNEYS_READY',
    blocks: [{
      type: 'SUMMARY', id: 'guidance-journeys-summary',
      title: `${rows.length} guide${rows.length === 1 ? '' : 's'} in progress`,
      body: [
        actNow ? `${actNow} ${actNow === 1 ? 'needs' : 'need'} attention now.` : 'None needs attention right now.',
        blocked ? `${blocked} ${blocked === 1 ? 'is' : 'are'} blocked until something else is done first.` : null,
      ].filter(Boolean).join(' '),
      tone: actNow ? 'CAUTION' : 'DEFAULT',
      actions: [],
    }, {
      type: 'GROUPED_LIST', filters: [], id: 'guidance-journeys-items', title: 'My guides',
      description: 'By urgency. Open one to work through its next step.',
      sections,
      collection: collectionDescriptor({ sourceTotal: rows.length, fetchedCount: rows.length, sections, nextPageAvailable: false }),
      actions: [],
    }, ...setAside, boundary],
    suggestions: [],
  };
}

async function guidanceJourneysResult(propertyId: string, userId: string, canStart: boolean): Promise<AskOperationResult> {
  const [payload, protectionContext, recentlyDismissed] = await Promise.all([
    guidanceJourneyService.getPropertyGuidance(propertyId, {}),
    getProtectionContextDecisions(propertyId, userId),
    canStart ? guidanceJourneyService.listRecentlyDismissedJourneys(propertyId) : Promise.resolve([]),
  ]);
  return guidanceJourneysFromView(payload, new Set(protectionContext.reconciliation.suppressedGuidanceSignalIds), propertyId, canStart, recentlyDismissed);
}

registerCapabilityHandler('guidance-overview.journeys', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return guidanceJourneysResult(envelope.propertyId!, envelope.userId, access.role !== HouseholdRole.VIEWER);
});

// Guided journey continuation, Phase 1 (docs/product/ASK_COZY_GUIDED_JOURNEY_CONTINUATION_FRD.md). A read of ONE journey:
// where it is, the current step and why it matters, what blocks it, what has been done and with what evidence. Reached
// only by a launch context naming the journey (a Home Action or a list item); there is no message pattern for it.
// Deterministic: guidanceJourneyService.getJourneyById is called with includeAIAdvice false. It follows a BRANCHED
// journey to its live child (the service does), and says so. Nothing is completed, skipped or dismissed here, and no
// step is finished on the homeowner's word: the steps link to their tools.
export const GUIDANCE_STEP_SKIP_MESSAGE = 'Skip this guided journey step.';
export const GUIDANCE_JOURNEY_DISMISS_MESSAGE = 'Dismiss this guided journey.';
/** The declared "Bring back" action on a dismissed journey (FRD v1.462). It runs through GUIDANCE_JOURNEY_DISMISS, told apart by its message. */
const restoreJourneyAction = (journeyId: string, style: 'PRIMARY' | 'SECONDARY' | 'QUIET' = 'SECONDARY') => ({
  id: GUIDANCE_JOURNEY_RESTORE_ACTION_ID, label: 'Bring this journey back', interactionType: 'START_WORKFLOW' as const, message: GUIDANCE_JOURNEY_RESTORE_MESSAGE,
  operationId: 'GUIDANCE_JOURNEY_DISMISS' as const, entityType: 'GUIDANCE_JOURNEY', entityId: journeyId, style,
});

type ContinueGuard = { blocked: boolean; blockedReason: string | null; targetAction: string } | null;

const ENDED_JOURNEY_TEXT: Record<string, [string, string, string]> = {
  COMPLETED: ['GUIDANCE_JOURNEY_COMPLETED', 'This guided journey is complete', 'Every required step is done. Nothing further is needed here.'],
  DISMISSED: ['GUIDANCE_JOURNEY_DISMISSED', 'This guided journey was dismissed', 'It was set aside, so Ask will not continue it unless you bring it back.'],
  ABORTED: ['GUIDANCE_JOURNEY_ENDED', 'This guided journey was stopped', 'It is no longer active, so Ask will not continue it.'],
  ARCHIVED: ['GUIDANCE_JOURNEY_ENDED', 'This guided journey is archived', 'It is no longer active, so Ask will not continue it.'],
};

/** Which execution-guard target applies to a step, or null when the step is not an execution step. */
export function guidanceGuardTargetForStep(step: { toolKey?: string | null; stepKey?: string | null; decisionStage?: string | null }): 'BOOKING' | 'INSPECTION_SCHEDULING' | 'CLAIM_ESCALATION' | 'EXECUTION' | null {
  const key = String(step.stepKey ?? '');
  if (step.toolKey === 'booking' || key === 'book_service' || key === 'route_specialist') return 'BOOKING';
  if (key.includes('schedule')) return 'INSPECTION_SCHEDULING';
  if (key.includes('claim') || key.includes('escalat')) return 'CLAIM_ESCALATION';
  if (step.decisionStage === 'EXECUTION') return 'EXECUTION';
  return null;
}

export function journeyTitleFor(journey: any): string {
  const family = String(journey.primarySignal?.signalIntentFamily ?? '').toLowerCase();
  const title = GUIDANCE_FAMILY_TITLES[family]
    ?? (journey.primarySignal?.signalIntentFamily ? titleCase(journey.primarySignal.signalIntentFamily) : `${titleCase(journey.issueDomain)} Action Plan`);
  const subject = journey.inventoryItem?.name?.trim() || GUIDANCE_DOMAIN_FOCUS_LABELS[journey.issueDomain] || titleCase(journey.issueDomain);
  return `${subject}: ${title}`;
}

/** What finishes a step, without how it is stored. */
export const stepFinish = (outcome: string) => outcome
  .replace(/, (?:recorded with the time and the signal version|with its exact wording, who and when),/, '')
  .replace(/^A fresh, saved coverage evaluation for this journey's subject/, 'A new, saved coverage check')
  .replace(/ (?:is recorded as|are recorded as|records|is) this step's proof\b/, '');

export function guidanceJourneyContinuation(journey: any, propertyId: string, options: { requestedJourneyId: string; guard?: ContinueGuard; canContribute?: boolean }): AskOperationResult {
  const boundary = (body: string): AskPresentationBlock => ({
    type: 'BOUNDARY', id: 'guidance-journey-boundary', title: 'Guidance, not a professional assessment', body, severity: 'INFO', suggestions: [],
  });
  const title = journeyTitleFor(journey);
  const ended = ENDED_JOURNEY_TEXT[String(journey.status)];
  if (ended) {
    return {
      status: 'ANSWERED', reasonCode: ended[0],
      blocks: [{ type: 'SUMMARY', id: 'guidance-journey-summary', title: ended[1], body: `${title}. ${ended[2]}`, tone: 'DEFAULT', actions: journey.status === 'DISMISSED' && options.canContribute === true ? [restoreJourneyAction(journey.id, 'PRIMARY')] : [] }, boundary('Guidance is a suggested path built from what is recorded for this home, not a professional assessment.')],
      suggestions: [],
    };
  }
  const { progress } = mapGuidanceJourney(journey);
  const steps = (journey.steps as any[]).map((step) => mapGuidanceStep(step)).filter((step) => !HIDDEN_STEP_REASON_CODES.includes(step.skippedReasonCode));
  const current = steps.find((step) => step.stepKey === journey.currentStepKey && step.status !== 'COMPLETED')
    ?? steps.find((step) => ['IN_PROGRESS', 'BLOCKED', 'PENDING'].includes(step.status)) ?? null;
  const followedBranch = options.requestedJourneyId !== journey.id;
  const missing: string[] = (journey.missingContextKeys ?? []).filter((key: unknown): key is string => typeof key === 'string');
  const blockedReason = current?.status === 'BLOCKED' ? current.blockedReason ?? 'Something else needs to be done first.' : null;
  // Phase 2: a step Ask can complete with recorded proof offers the in-Ask path as the primary action (never when blocked).
  const currentInAsk = current ? askGuidanceStepMode(current.toolKey, current.stepKey).inAsk ?? null : null;
  const blocks: AskPresentationBlock[] = [];
  const open = ['ACTIVE', 'NOT_STARTED'].includes(String(journey.status));
  const canWrite = options.canContribute === true && open;
  const canSkip = Boolean(current) && canWrite
    && ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(String(current?.status))
    && getStepSkipPolicy(journey.journeyTypeKey ?? null, String(current?.stepKey)) !== 'DISALLOWED';
  const unavailable = options.guard?.blocked ? options.guard.blockedReason ?? 'an earlier step is not done.' : null;
  const completedCount = steps.filter((step) => step.status === 'COMPLETED').length;
  const skippedCount = steps.filter((step) => step.status === 'SKIPPED').length;
  const position = current ? steps.findIndex((step) => step.id === current.id) + 1 : steps.length;
  const percent = steps.length ? Math.round((completedCount / steps.length) * 100) : 0;
  const readiness = GUIDANCE_READINESS_LABELS[journey.executionReadiness];
  // What the journey still lacks, in homeowner words. A key Ask does not classify is shown with generic copy (never the raw key) and logged once.
  const stepLabels = new Map(steps.map((step) => [step.stepKey as string, step.label as string]));
  const missingItems = missing.map((key) => {
    const item = classifyGuidanceContextKey(key, stepLabels);
    if (!item.known) reportUnclassifiedGuidanceContextKey(key);
    return item;
  });
  const shownMissing = missingItems.filter((item, index) => item.known || missingItems.findIndex((other) => !other.known) === index);
  const resolvable = missingItems.filter((item) => item.resolution.type !== 'UNAVAILABLE' && (item.minimumRole !== 'CONTRIBUTOR' || options.canContribute === true));

  // One purpose-built workspace instead of a summary plus a generic list: where the journey stands, the step to do now (what it is, what it needs,
  // what finishing it records), the ordered rail, and what has been recorded. Skip and dismiss are quiet actions the client keeps behind a menu.
  type WorkspaceBlock = Extract<AskPresentationBlock, { type: 'TASK_GUIDE' }>;
  const actions: WorkspaceBlock['actions'] = [];
  if (currentInAsk && !blockedReason && !options.guard?.blocked) {
    actions.push({
      id: 'continue-step-in-ask', label: currentInAsk.label, interactionType: 'START_WORKFLOW' as const, message: currentInAsk.message,
      operationId: currentInAsk.operationId, style: 'PRIMARY' as const,
      ...(currentInAsk.carriesStep === 'ENTITY' && current ? { entityType: 'GUIDANCE_STEP', entityId: current.id } : {}),
      ...(currentInAsk.carriesStep === 'FIELD' && current ? { guidanceStepId: current.id } : {}),
    });
  }
  // A missing detail an Ask operation can resolve is offered as its own governed action (at most two), after the step's primary action.
  resolvable.filter((item) => item.resolution.type === 'RUN_OPERATION').slice(0, 2).forEach((item, index) => {
    const resolution = item.resolution as Extract<typeof item.resolution, { type: 'RUN_OPERATION' }>;
    actions.push({
      id: `resolve-missing-context-${index + 1}`, label: resolution.label, interactionType: 'START_WORKFLOW' as const, message: resolution.message,
      operationId: resolution.operationId, style: 'SECONDARY' as const,
    });
  });
  if (canSkip && current) {
    actions.push({
      id: 'skip-guided-journey-step', label: 'Skip this step', interactionType: 'START_WORKFLOW' as const, message: GUIDANCE_STEP_SKIP_MESSAGE,
      operationId: 'GUIDANCE_STEP_SKIP', entityType: 'GUIDANCE_STEP', entityId: current.id, style: 'QUIET' as const,
    });
  }
  if (canWrite) {
    actions.push({
      id: 'dismiss-guided-journey', label: 'Dismiss this journey', interactionType: 'START_WORKFLOW' as const, message: GUIDANCE_JOURNEY_DISMISS_MESSAGE,
      operationId: 'GUIDANCE_JOURNEY_DISMISS', entityType: 'GUIDANCE_JOURNEY', entityId: journey.id, style: 'QUIET' as const,
    });
  }

  const evidenceRows = ((journey.evidences ?? []) as any[]).map((row) => mapGuidanceEvidence(row))
    .filter((row) => row.status !== 'REJECTED' && row.status !== 'SUPERSEDED' && !row.invalidatedAt);
  const stepLabel = new Map(steps.map((step) => [step.id, step.label]));
  const facts = current ? [
    // A step that can be finished here has its own button, so only what finishes it needs saying.
    ...(currentInAsk ? [{ label: 'What finishes this step', value: stepFinish(currentInAsk.outcome) }]
      : [{ label: 'Not in the app yet', value: canSkip ? 'You can skip this step and carry on.' : 'You can’t finish this step here yet.' }]),
    ...(blockedReason ? [{ label: 'Blocked', value: blockedReason.slice(0, 200) }] : []),
    ...(unavailable ? [{ label: 'Not available yet', value: unavailable.slice(0, 200) }] : []),
    ...shownMissing.slice(0, 3).map((item) => ({
      label: `Missing: ${item.label}`.slice(0, 60),
      value: `${item.explanation}${item.resolution.type === 'UNAVAILABLE' && item.known ? ' Ask can’t collect this yet.' : ''}`.slice(0, 200),
    })),
  ] : [];

  blocks.push({
    type: 'TASK_GUIDE', id: 'guidance-journey-workspace', title,
    summary: [
      followedBranch ? 'This plan branched from an earlier one, so this is the plan now in progress.' : null,
      !current ? 'Every step is done or set aside.' : blockedReason ? `Blocked: ${blockedReason}` : `Next: ${current.label}.`,
    ].filter(Boolean).join(' '),
    eyebrow: ['Guided journey'], icon: journey.issueDomain === 'SAFETY' ? 'SAFETY' : 'TASK',
    chips: [{
      label: resolvable.length ? `Add ${resolvable.length} detail${resolvable.length === 1 ? '' : 's'} to continue`
        : missing.length ? 'Needs information Ask can’t collect yet' : readiness ?? 'In progress',
      kind: 'STATUS' as const,
    }],
    main: current ? { title: 'Current step', body: (current.description ?? current.label).slice(0, 800), facts } : null,
    history: evidenceRows.slice(0, 5).map((row) => ({
      label: `${stepLabel.get(row.stepId) ?? 'Step'}: ${row.proofType ? titleCase(row.proofType) : titleCase(row.evidenceType)}`.slice(0, 60),
      value: (row.status === 'VERIFIED' ? 'Verified' : row.sourceType === 'USER_INPUT' ? 'Reported by you' : 'Recorded by the tool').slice(0, 60),
    })),
    notes: [],
    actions,
    ...(steps.length > 0 && steps.length <= 40 ? {
      progress: {
        current: Math.min(Math.max(position, 1), steps.length), total: steps.length, completed: completedCount, skipped: skippedCount,
        label: current ? `Step ${position} of ${steps.length} \u00b7 ${percent}% done` : `All ${steps.length} steps done or set aside`, asOf: new Date().toISOString(),
      },
      outline: steps.map((step) => ({
        stepId: step.id, title: step.label.slice(0, 160), optional: !step.isRequired,
        state: step.status === 'COMPLETED' ? 'DONE' as const : step.status === 'SKIPPED' ? 'SKIPPED' as const : step.id === current?.id ? 'CURRENT' as const : 'UPCOMING' as const,
      })),
    } : {}),
  } satisfies WorkspaceBlock);

  const governance = current?.governance;
  const boundaryParts = [
    governance?.professionalBoundary,
    governance?.conservativeFallback,
    governance?.emergencyEscalation,
    options.guard?.blocked ? `This step is not available yet: ${options.guard.blockedReason ?? 'an earlier step is not done.'}` : null,
  ].filter((part): part is string => Boolean(part && part.trim()));
  blocks.push(boundary(boundaryParts.length ? boundaryParts.join(' ') : 'Each step is a suggested path built from what is recorded for this home. A professional should confirm anything safety-related.'));

  return {
    status: 'ANSWERED', reasonCode: followedBranch ? 'GUIDANCE_JOURNEY_BRANCH_FOLLOWED' : 'GUIDANCE_JOURNEY_READY',
    blocks, suggestions: [],
  };
}

async function guidanceJourneyContinueResult(userId: string, propertyId: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const journeyId = launchContext?.entityType === 'GUIDANCE_JOURNEY' ? launchContext.entityId : null;
  const gone = (title: string, body: string, reasonCode: string): AskOperationResult => ({
    status: 'NOT_APPLICABLE', reasonCode,
    blocks: [{ type: 'EMPTY_STATE', id: 'guidance-journey-unavailable', title, body, actions: [] }],
    suggestions: [],
  });
  if (!journeyId) return gone('Choose a guided journey', 'Open a journey from your guided journeys list to see where it stands.', 'GUIDANCE_JOURNEY_REQUIRED');
  let journey: any;
  try {
    journey = await guidanceJourneyService.getJourneyById(propertyId, journeyId, null, { includeAIAdvice: false });
  } catch (error: any) {
    if (error?.code === 'GUIDANCE_JOURNEY_NOT_FOUND') {
      return gone('This guided journey is no longer available', 'It was removed or does not belong to this home. Ask will not substitute a different journey.', 'GUIDANCE_JOURNEY_NOT_FOUND');
    }
    throw error;
  }
  // Same suppression the list applies: a journey whose signal the protection-context reconciliation hides is not shown.
  const protectionContext = await getProtectionContextDecisions(propertyId, userId);
  if (journey.primarySignalId && protectionContext.reconciliation.suppressedGuidanceSignalIds.includes(journey.primarySignalId)) {
    return gone('This guided journey is no longer surfaced', 'Current protection details for this home no longer support it. Ask will not substitute a different journey.', 'GUIDANCE_JOURNEY_SUPPRESSED');
  }
  let guard: ContinueGuard = null;
  if (journey.status === 'ACTIVE' || journey.status === 'BRANCHED') {
    const currentStep = (journey.steps as any[]).find((step) => step.stepKey === journey.currentStepKey && step.status !== 'COMPLETED')
      ?? (journey.steps as any[]).find((step) => ['IN_PROGRESS', 'BLOCKED', 'PENDING'].includes(step.status));
    const target = currentStep ? guidanceGuardTargetForStep(currentStep) : null;
    if (target) {
      const result = await guidanceBookingGuardService.evaluateExecutionGuard({ propertyId, journeyId: journey.id, targetAction: target });
      guard = { blocked: result.blocked, blockedReason: result.blockedReason, targetAction: target };
    }
  }
  const access = await ensurePropertyAccess(userId, propertyId);
  return guidanceJourneyContinuation(journey, propertyId, { requestedJourneyId: journeyId, guard, canContribute: access.role !== HouseholdRole.VIEWER });
}

registerCapabilityHandler('guidance-overview.continue', async (envelope) => guidanceJourneyContinueResult(envelope.userId, envelope.propertyId!, envelope.launchContext));

// ---------------------------------------------------------------------------
// Guided journey continuation, Phase 3: skip one step / dismiss one journey. Both are confirmation-gated writes over the
// same services the Guidance Overview page's controllers call (guidanceStepResolverService.markStepStatus with reason
// code USER_SKIPPED, guidanceJourneyService.dismissJourney), reached only by the declared actions on the continuation
// view (declared-action-only start, write rule 3). The services enforce the skip policy, the prerequisite steps and the
// transition rules; the propose step refuses early what policy forbids, and the confirm step re-reads the live state.
// ---------------------------------------------------------------------------
const guidanceWriteError = (message: string, code: string) => Object.assign(new Error(message), { code });

const guidanceWriteBoundary = (propertyId: string, title: string, body: string, status: 'BLOCKED' | 'NOT_APPLICABLE', reasonCode: string): AskOperationResult => ({
  status, reasonCode,
  blocks: [{ type: 'BOUNDARY', id: 'guidance-step-boundary', title, body, severity: 'INFO', suggestions: ['Show my guided journeys'] }],
  suggestions: [],
});

export const guidanceStepContextVersion = (step: { id: string; status: string; updatedAt: Date | string }, journey: { status: string; version?: number | null }) =>
  createHash('sha256').update(`${step.id}:${step.status}:${new Date(step.updatedAt).toISOString()}:${journey.status}:${journey.version ?? 0}`).digest('hex');
export const guidanceJourneyDismissContextVersion = (journey: { id: string; status: string; version?: number | null }) =>
  createHash('sha256').update(`${journey.id}:${journey.status}:${journey.version ?? 0}`).digest('hex');

async function loadGuidanceStepForWrite(propertyId: string, stepId: string) {
  return getGuidanceModels().guidanceJourneyStep.findFirst({
    where: { id: stepId, journey: { propertyId } },
    include: { journey: { select: { id: true, status: true, version: true, journeyTypeKey: true, issueDomain: true, primarySignal: { select: { signalIntentFamily: true } }, inventoryItem: { select: { name: true } } } } },
  });
}

async function loadGuidanceJourneyForWrite(propertyId: string, journeyId: string) {
  return getGuidanceModels().guidanceJourney.findFirst({
    where: { id: journeyId, propertyId },
    select: { id: true, status: true, version: true, issueDomain: true, primarySignal: { select: { signalIntentFamily: true } }, inventoryItem: { select: { name: true } } },
  });
}

async function guidanceStepSkipResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const stepId = launchContext?.entityType === 'GUIDANCE_STEP' ? launchContext.entityId : null;
  const declared = launchContext?.operationId === 'GUIDANCE_STEP_SKIP' && launchContext.surface !== 'ASK_REFRESH' && message.trim() === GUIDANCE_STEP_SKIP_MESSAGE;
  if (!stepId || !declared) return guidanceWriteBoundary(propertyId, 'Choose the step from its journey', 'Open the guided journey and use the step\'s own action. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_STEP_REQUIRED');
  if (access.role === HouseholdRole.VIEWER) return guidanceWriteBoundary(propertyId, 'A contributor or owner is needed', 'Only a contributor or owner can skip a step in Ask. Nothing was changed.', 'BLOCKED', 'GUIDANCE_STEP_PERMISSION_REQUIRED');
  const step = await loadGuidanceStepForWrite(propertyId, stepId);
  if (!step) return guidanceWriteBoundary(propertyId, 'This step is no longer available', 'It was removed or does not belong to this home. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_STEP_NOT_FOUND');
  if (!['ACTIVE', 'NOT_STARTED'].includes(String(step.journey.status))) {
    return guidanceWriteBoundary(propertyId, 'This journey is no longer active', 'Steps of a journey that is finished, dismissed or branched cannot be skipped. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_STEP_JOURNEY_NOT_ACTIVE');
  }
  if (step.status === 'SKIPPED') {
    return { status: 'COMPLETED', reasonCode: 'GUIDANCE_STEP_ALREADY_SKIPPED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `guidance-step-skip-${step.id}`, title: 'Already skipped', status: 'COMPLETED', description: 'Nothing was changed.', details: [{ label: 'Step', value: step.label }], actions: [] }], suggestions: [] };
  }
  if (step.status === 'COMPLETED') return guidanceWriteBoundary(propertyId, 'This step is already done', 'A completed step is not skipped. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_STEP_ALREADY_COMPLETED');
  if (getStepSkipPolicy(step.journey.journeyTypeKey ?? null, step.stepKey) === 'DISALLOWED') {
    return guidanceWriteBoundary(propertyId, 'This step cannot be skipped', 'This step is required by the plan\'s policy, so it has to be finished rather than skipped. Nothing was changed.', 'BLOCKED', 'GUIDANCE_STEP_SKIP_DISALLOWED');
  }
  const contextVersion = guidanceStepContextVersion(step, step.journey);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const consequence = step.isRequired || getStepSkipPolicy(step.journey.journeyTypeKey ?? null, step.stepKey) === 'DISCOURAGED'
    ? 'This step is recommended. Skipping it can reduce confidence in the plan and delay resolution.'
    : 'You can skip this step; the plan carries on with the next one.';
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'GUIDANCE_STEP_SKIP_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      guidanceStepId: step.id, guidanceStepContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'guidance-step-skip-review', title: `Review skipping "${step.label}"`, body: `Nothing has changed yet. ${consequence}`, tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `guidance-step-skip-${step.id}-1`, version: 1, title: `Skip "${step.label}"?`, description: consequence,
      fields: [{ label: 'Step', value: step.label }, { label: 'Journey', value: journeyTitleFor(step.journey) }],
      editableFields: [], confirmLabel: 'Skip step', consentText: 'I want to skip this step of the guided journey.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

function dismissReasonCapture(contextVersion: string, entered?: Record<string, unknown>): AskCaptureRequest {
  return {
    requirementId: 'guidance-journey-dismiss-reason-inputs', captureKey: GUIDANCE_JOURNEY_DISMISS_REASON_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: 'Why are you setting this aside?', question: 'You can tell us why, or just continue without saying.',
    helpText: 'Optional. It is feedback only: it is not treated as a fact about your home and changes nothing else. Please leave out payment or personal identification details.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'reason', label: 'Reason', required: false, inputSchema: { type: 'SINGLE_SELECT', options: GUIDANCE_DISMISS_REASONS.map((entry) => ({ label: entry.label, value: entry.value })) } },
      { key: 'note', label: 'Anything to add (optional)', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 300 } },
    ] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: entered ?? {}, allowNotSure: false, sensitivity: 'STANDARD',
    destinationLabel: 'Used to prepare this change; nothing is saved until you confirm', confirmationText: null, expectedContextVersion: contextVersion,
  };
}

export async function guidanceJourneyDismissResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext'], supplied?: Record<string, unknown>): Promise<AskOperationResult> {
  if (message.trim() === GUIDANCE_JOURNEY_RESTORE_MESSAGE) return guidanceJourneyRestoreResult(userId, propertyId, launchContext);
  const access = await ensurePropertyAccess(userId, propertyId);
  const journeyId = launchContext?.entityType === 'GUIDANCE_JOURNEY' ? launchContext.entityId : null;
  const declared = launchContext?.operationId === 'GUIDANCE_JOURNEY_DISMISS' && launchContext.surface !== 'ASK_REFRESH' && message.trim() === GUIDANCE_JOURNEY_DISMISS_MESSAGE;
  if (!journeyId || !declared) return guidanceWriteBoundary(propertyId, 'Choose the journey first', 'Open the guided journey and use its own action. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_REQUIRED');
  if (access.role === HouseholdRole.VIEWER) return guidanceWriteBoundary(propertyId, 'A contributor or owner is needed', 'Only a contributor or owner can dismiss a journey in Ask. Nothing was changed.', 'BLOCKED', 'GUIDANCE_JOURNEY_PERMISSION_REQUIRED');
  const journey = await loadGuidanceJourneyForWrite(propertyId, journeyId);
  if (!journey) return guidanceWriteBoundary(propertyId, 'This journey is no longer available', 'It was removed or does not belong to this home. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_NOT_FOUND');
  if (journey.status === 'DISMISSED') {
    return { status: 'COMPLETED', reasonCode: 'GUIDANCE_JOURNEY_ALREADY_DISMISSED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `guidance-journey-dismiss-${journey.id}`, title: 'Already dismissed', status: 'COMPLETED', description: 'Nothing was changed.', details: [{ label: 'Journey', value: journeyTitleFor(journey) }], actions: [] }], suggestions: [] };
  }
  if (!['ACTIVE', 'NOT_STARTED'].includes(String(journey.status))) {
    return guidanceWriteBoundary(propertyId, 'This journey cannot be dismissed', 'Only a journey that is still open can be dismissed. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_NOT_OPEN');
  }
  const contextVersion = guidanceJourneyDismissContextVersion(journey);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const launchParameters = { guidanceJourneyDismissLaunch: { journeyId: journey.id, sourceExecutionId: launchContext?.sourceExecutionId ?? null } };
  // The reason is optional (owner ruling D3b): the form is asked once, and submitting it empty, or choosing "rather not say", dismisses with no reason.
  if (!supplied) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'GUIDANCE_JOURNEY_DISMISS_REASON_REQUESTED', contextVersion, parameters: launchParameters,
      blocks: [{ type: 'SUMMARY', id: 'guidance-journey-dismiss-reason', title: `Dismiss ${journeyTitleFor(journey)}?`, body: 'Nothing has changed yet. You can say why, or continue without saying.', tone: 'DEFAULT', actions: [] }],
      captureRequests: [dismissReasonCapture(contextVersion)], suggestions: [],
    };
  }
  const answer = GuidanceDismissReasonAnswerSchema.safeParse(supplied);
  if (!answer.success) return guidanceWriteBoundary(propertyId, 'Check the reason', 'Choose one of the listed reasons, or leave it blank. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_DISMISS_REASON_INVALID');
  const reasonText = dismissalReasonText(answer.data);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'GUIDANCE_JOURNEY_DISMISS_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      guidanceJourneyId: journey.id, guidanceJourneyDismissContextVersion: contextVersion, guidanceJourneyDismissReason: reasonText, ...launchParameters,
      sourceExecutionId: launchContext?.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'guidance-journey-dismiss-review', title: `Review dismissing ${journeyTitleFor(journey)}`, body: 'Nothing has changed yet. A dismissed journey leaves your guided journeys list, and you can bring it back later with its steps and history.', tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `guidance-journey-dismiss-${journey.id}-1`, version: 1, title: 'Dismiss this guided journey?', description: `${journeyTitleFor(journey)}. You can bring it back later; its steps and history are kept.`,
      fields: [{ label: 'Journey', value: journeyTitleFor(journey) }, { label: 'Reason', value: reasonText ?? 'None given' }],
      editableFields: [], confirmLabel: 'Dismiss journey', consentText: 'I do not want to pursue this guided journey.', expiresAt: expiresAt.toISOString(),
    },
    captureRequests: [dismissReasonCapture(contextVersion, answer.data as unknown as Record<string, unknown>)],
    suggestions: [],
  };
}

/** Brings a dismissed journey back (owner ruling D3a): the same journey, to where it was, only while it is still valid; otherwise it says why and a new one can be started. */
async function guidanceJourneyRestoreResult(userId: string, propertyId: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const journeyId = launchContext?.entityType === 'GUIDANCE_JOURNEY' ? launchContext.entityId : null;
  const declared = launchContext?.operationId === 'GUIDANCE_JOURNEY_DISMISS' && launchContext.surface !== 'ASK_REFRESH';
  if (!journeyId || !declared) return guidanceWriteBoundary(propertyId, 'Choose the journey first', 'Open the guided journey and use its own action. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_REQUIRED');
  if (access.role === HouseholdRole.VIEWER) return guidanceWriteBoundary(propertyId, 'A contributor or owner is needed', 'Only a contributor or owner can bring a journey back in Ask. Nothing was changed.', 'BLOCKED', 'GUIDANCE_JOURNEY_PERMISSION_REQUIRED');
  let assessment;
  try { assessment = await guidanceJourneyService.assessJourneyRestoration(propertyId, journeyId); } catch (error: any) {
    if (error?.code === 'GUIDANCE_JOURNEY_NOT_FOUND') return guidanceWriteBoundary(propertyId, 'This journey is no longer available', 'It was removed or does not belong to this home. Nothing was changed.', 'NOT_APPLICABLE', 'GUIDANCE_JOURNEY_NOT_FOUND');
    throw error;
  }
  const title = journeyTitleFor(assessment.journey);
  if (assessment.outcome === 'ALREADY_OPEN') {
    return { status: 'COMPLETED', reasonCode: 'GUIDANCE_JOURNEY_ALREADY_RESTORED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: `guidance-journey-restore-${assessment.journey.id}`, title: 'Already back', status: 'COMPLETED', description: 'This journey is already open. Nothing was changed.', details: [{ label: 'Journey', value: title }], actions: [] }], suggestions: [] };
  }
  if (assessment.outcome === 'NOT_RESTORABLE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: assessment.reasonCode,
      blocks: [{ type: 'BOUNDARY', id: 'guidance-step-boundary', title: 'This journey cannot be brought back', body: `${assessment.message} Nothing was changed, and a new guided plan can be started instead.`, severity: 'INFO', suggestions: ['Start a guided plan', 'Show my guided journeys'] }],
      suggestions: [],
    };
  }
  const contextVersion = guidanceJourneyDismissContextVersion(assessment.journey);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'GUIDANCE_JOURNEY_RESTORE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { guidanceJourneyRestoreId: assessment.journey.id, guidanceJourneyRestoreContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'guidance-journey-restore-review', title: `Review bringing back ${title}`, body: 'Nothing has changed yet. The journey returns to where it was, with its steps and history.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `guidance-journey-restore-${assessment.journey.id}-1`, version: 1, title: 'Bring this guided journey back?', description: `${title}. It returns to ${assessment.restoreTo === 'NOT_STARTED' ? 'not started' : 'in progress'}, as it was before it was dismissed.`,
      fields: [{ label: 'Journey', value: title }, ...(assessment.dismissedReason ? [{ label: 'You dismissed it because', value: assessment.dismissedReason }] : [])],
      editableFields: [], confirmLabel: 'Bring it back', consentText: 'I want to continue this guided journey.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function guidanceWriteReceipt(ctx: ConfirmCapabilityContext, id: string, block: Extract<AskPresentationBlock, { type: 'WORKFLOW_PROGRESS' }>, reasonCode: string, artifactType: string): Promise<ConfirmCapabilityResult> {
  const result: AskOperationResult = { status: 'COMPLETED', reasonCode, blocks: [block], suggestions: [] };
  const refresh = await reconcileAskExecutionSideEffects(ctx.userId, ctx.execution, ctx.parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({ type: 'BOUNDARY', id: `guidance-refresh-failed-${id}`, severity: 'CAUTION', title: 'Saved; view could not refresh', body: 'This was saved. The journey view you were looking at could not refresh automatically; ask "Show my guided journeys" to see its current state.', suggestions: ['Show my guided journeys'] });
  }
  return { result, artifactType, artifactId: id, refreshedExecutions: refresh.refreshedExecutions };
}

// A service refusal (policy, prerequisites, transition) is the homeowner's answer, not a crash.
function guidanceServiceRefusal(error: any): never {
  if (error?.code && typeof error.statusCode === 'number' && error.statusCode < 500) {
    throw guidanceWriteError(error.message, error.code === 'GUIDANCE_STEP_SKIP_DISALLOWED' || error.code === 'GUIDANCE_PREREQUISITE_INCOMPLETE' ? 'ASK_CONFIRMATION_NOT_ACTIVE' : 'ASK_CONTEXT_VERSION_CONFLICT');
  }
  throw error;
}

async function confirmGuidanceStepSkip(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw guidanceWriteError('A contributor or owner is required to skip a step in Ask.', 'ASK_PERMISSION_REQUIRED');
  const stepId = typeof parameters.guidanceStepId === 'string' ? parameters.guidanceStepId : null;
  if (!stepId) throw guidanceWriteError('The step selection is invalid.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  const step = await loadGuidanceStepForWrite(execution.propertyId, stepId);
  if (!step) throw guidanceWriteError('This guided journey step is no longer available.', 'ASK_CONTEXT_VERSION_CONFLICT');
  const alreadyApplied = step.status === 'SKIPPED';
  if (!alreadyApplied) {
    if (parameters.guidanceStepContextVersion !== guidanceStepContextVersion(step, step.journey)) {
      throw guidanceWriteError('This step changed while confirmation was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
    }
    try {
      await guidanceStepResolverService.markStepStatus({ propertyId: execution.propertyId, stepId, nextStatus: 'SKIPPED', reasonCode: 'USER_SKIPPED', actorUserId: userId });
    } catch (error) { guidanceServiceRefusal(error); }
  }
  return guidanceWriteReceipt(ctx, step.id, {
    type: 'WORKFLOW_PROGRESS', id: `guidance-step-skip-${step.id}`, title: alreadyApplied ? 'Already skipped' : 'Step skipped', status: 'COMPLETED',
    description: alreadyApplied ? 'Nothing was changed.' : 'The journey carries on with its next step.',
    details: [{ label: 'Step', value: step.label }, { label: 'Journey', value: journeyTitleFor(step.journey) }], actions: [],
  }, alreadyApplied ? 'GUIDANCE_STEP_ALREADY_SKIPPED' : 'GUIDANCE_STEP_SKIPPED', 'GUIDANCE_JOURNEY_STEP');
}

async function confirmGuidanceJourneyRestore(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw guidanceWriteError('A contributor or owner is required to bring a journey back in Ask.', 'ASK_PERMISSION_REQUIRED');
  const journeyId = typeof parameters.guidanceJourneyRestoreId === 'string' ? parameters.guidanceJourneyRestoreId : null;
  if (!journeyId) throw guidanceWriteError('The journey selection is invalid.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  const journey = await loadGuidanceJourneyForWrite(execution.propertyId, journeyId);
  if (!journey) throw guidanceWriteError('This guided journey is no longer available.', 'ASK_CONTEXT_VERSION_CONFLICT');
  const alreadyApplied = journey.status !== 'DISMISSED';
  if (!alreadyApplied) {
    if (parameters.guidanceJourneyRestoreContextVersion !== guidanceJourneyDismissContextVersion(journey)) {
      throw guidanceWriteError('This journey changed while confirmation was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
    }
    try { await guidanceJourneyService.restoreJourney(execution.propertyId, journeyId, userId); } catch (error) { guidanceServiceRefusal(error); }
  }
  return guidanceWriteReceipt(ctx, journey.id, {
    type: 'WORKFLOW_PROGRESS', id: `guidance-journey-restore-${journey.id}`, title: alreadyApplied ? 'Already back' : 'Journey brought back', status: 'COMPLETED',
    description: alreadyApplied ? 'Nothing was changed.' : 'It is open again, where it was, with its steps and history.',
    details: [{ label: 'Journey', value: journeyTitleFor(journey) }], actions: [],
  }, alreadyApplied ? 'GUIDANCE_JOURNEY_ALREADY_RESTORED' : 'GUIDANCE_JOURNEY_RESTORED', 'GUIDANCE_JOURNEY');
}

async function confirmGuidanceJourneyDismiss(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  if (typeof ctx.parameters.guidanceJourneyRestoreId === 'string') return confirmGuidanceJourneyRestore(ctx);
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw guidanceWriteError('A contributor or owner is required to dismiss a journey in Ask.', 'ASK_PERMISSION_REQUIRED');
  const journeyId = typeof parameters.guidanceJourneyId === 'string' ? parameters.guidanceJourneyId : null;
  if (!journeyId) throw guidanceWriteError('The journey selection is invalid.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  const journey = await loadGuidanceJourneyForWrite(execution.propertyId, journeyId);
  if (!journey) throw guidanceWriteError('This guided journey is no longer available.', 'ASK_CONTEXT_VERSION_CONFLICT');
  const alreadyApplied = journey.status === 'DISMISSED';
  if (!alreadyApplied) {
    if (parameters.guidanceJourneyDismissContextVersion !== guidanceJourneyDismissContextVersion(journey)) {
      throw guidanceWriteError('This journey changed while confirmation was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
    }
    // The optional reason was re-validated into text when the confirmation was prepared; it is feedback only and never blocks the dismissal.
    const reason = typeof parameters.guidanceJourneyDismissReason === 'string' && parameters.guidanceJourneyDismissReason.trim() ? parameters.guidanceJourneyDismissReason.trim().slice(0, 500) : null;
    await guidanceJourneyService.dismissJourney(execution.propertyId, journeyId, userId, reason);
  }
  return guidanceWriteReceipt(ctx, journey.id, {
    type: 'WORKFLOW_PROGRESS', id: `guidance-journey-dismiss-${journey.id}`, title: alreadyApplied ? 'Already dismissed' : 'Journey dismissed', status: 'COMPLETED',
    description: alreadyApplied ? 'Nothing was changed.' : 'It no longer appears in your guided journeys. You can bring it back at any time.',
    details: [{ label: 'Journey', value: journeyTitleFor(journey) }], actions: alreadyApplied ? [] : [restoreJourneyAction(journey.id)],
  }, alreadyApplied ? 'GUIDANCE_JOURNEY_ALREADY_DISMISSED' : 'GUIDANCE_JOURNEY_DISMISSED', 'GUIDANCE_JOURNEY');
}

registerCapabilityHandler('guidance-overview.step-skip', async (envelope) => guidanceStepSkipResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));
registerCapabilityHandler('guidance-overview.journey-dismiss', async (envelope) => guidanceJourneyDismissResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));
registerConfirmCapabilityHandler('guidance-overview.step-skip', confirmGuidanceStepSkip);
registerConfirmCapabilityHandler('guidance-overview.journey-dismiss', confirmGuidanceJourneyDismiss);
