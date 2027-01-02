// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { BuyerPlanPriority, HomeBuyerTaskStatus, HouseholdRole } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { CLOSING_HOME_LANES, HomeBuyerTaskService } from '../../HomeBuyerTask.service';
import type { BuyerClosingHomeLaneKey } from '../../../productFramework/buyerAcquisition.contract';
import { BuyerPurchaseLenderReadinessService } from '../../buyerPurchaseLenderReadiness.service';
import { BuyerTitleEscrowService } from '../../buyerTitleEscrow.service';
import { BuyerWalkthroughService } from '../../buyerWalkthrough.service';
import { INSPECTION_HOME_SYSTEMS } from '../support/inspectionFindingDecisionCommand';
import { receiptFollowUpAction } from '../support/receiptFollowUps';
import { SETUP_ACTION_IDS, SETUP_MESSAGES } from '../support/buyerPlanSetupCommand';
import { CD_ACTION_IDS, CD_MESSAGES, type CdKind } from '../support/buyerClosingDisclosureCommand';
import { CONTRACT_ACTION_IDS, CONTRACT_ENTITY_TYPE, CONTRACT_MESSAGES, type ContractKind } from '../support/buyerContractCommand';
import { CLOSING_ITEM_ACTION_IDS, CLOSING_ITEM_ENTITY_TYPES, CLOSING_ITEM_MESSAGES, closingItemUpdatable, type ClosingItemKind } from '../support/buyerClosingItemCommand';
import {
  ISSUE_STATUS_LABELS, OBSERVATION_CATEGORIES, OBSERVATION_STATUS_LABELS, WALKTHROUGH_ACTION_IDS, WALKTHROUGH_ENTITY_TYPES, WALKTHROUGH_MESSAGES, issueKinds, observationKinds,
  walkthroughCompletionBlockers, type WalkthroughKind,
} from '../support/buyerWalkthroughCommand';
const WALKTHROUGH_OBSERVATION_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(OBSERVATION_CATEGORIES);
// Lender-condition and title-issue controls (FRD v1.346): declared actions on the readiness answers; the command re-checks everything.
const closingItemSummaryAction = (kind: ClosingItemKind, labelText: string) => ({
  id: CLOSING_ITEM_ACTION_IDS[kind], label: labelText, message: CLOSING_ITEM_MESSAGES[kind], interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_CLOSING_ITEM_COMMAND' as const, style: 'SECONDARY' as const,
});
const closingItemRowAction = (kind: ClosingItemKind, labelText: string) => ({
  id: CLOSING_ITEM_ACTION_IDS[kind], label: labelText, message: CLOSING_ITEM_MESSAGES[kind], interactionType: 'MUTATE_RECORD' as const, operationId: 'BUYER_CLOSING_ITEM_COMMAND' as const, style: 'SECONDARY' as const,
});
import { BuyerClosingDisclosureService } from '../../buyerClosingDisclosure.service';
import { BuyerClosingDayService } from '../../buyerClosingDay.service';
import { closingFormAction, closingGapList, professionalCloseGaps, type ClosingDayView, PROFESSIONAL_CLOSE_ACTION_ID, PROFESSIONAL_CLOSE_ENTITY_TYPE, PROFESSIONAL_CLOSE_MESSAGE } from '../support/buyerProfessionalCloseCommand';
import { BuyerContractService } from '../../buyerContract.service';
import { buyerTaskSubjectFromMessage, buyerTaskTitleFromMessage, buyerTaskUpdateActionFromMessage, matchBuyerTask } from '../support/buyerTaskSeed';
import { buyerPlanContextProvider } from '../../skills/context/buyerPlanContext.provider';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { buyerSetupPrompt } from '../askBuyerPlanPresentation';
import { calendarDay, humanDate, money } from '../askFormatting';
import { getAskPropertyTimezone } from '../askExecutionContext';
import { BUYER_FINDING_ENTITY_TYPE, BUYER_NEGOTIATION_ACTION_IDS, BUYER_NEGOTIATION_MESSAGES } from '../support/negotiationShieldBuyer';
import { AskViewState, BUYER_FINDING_DISPOSITION_LABELS, durableFreeTextClarification, ensurePropertyAccess, safeTimezone } from '../askHandlerSupport';
import { extractMaintenanceDueDate, loadAskViewState, maintenanceUpdateAction, maintenanceUpdateSubject } from '../handlers/maintenance.handler';
import { collectionDescriptor } from '../support/collectionDescriptor';

const boundedCollection = (source: readonly unknown[], limit: number) => collectionDescriptor({
  sourceTotal: source.length,
  fetchedCount: source.length,
  sections: [{ items: source.slice(0, limit) }],
  nextPageAvailable: false,
});

// B06 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md):
// confirmBuyerTaskUpdate/confirmBuyerTaskComplete previously threw a static
// "This task changed while the confirmation was open. Review its current
// status and try again." on every conflict, regardless of operation or
// what actually changed -- the shared generic error-catch wrapper renders
// error.message directly as the WORKFLOW_PROGRESS block's description with
// details/actions hardcoded empty, so a static message IS the entire
// disclosure. Mirrors maintenanceConflictDescription's own shape exactly
// (same "already completed/cancelled" special cases, same "current
// status, priority and due date" fallback), adapted to Buyer's own
// HomeBuyerTaskStatus/BuyerPlanPriority enums rather than Maintenance's.
export function buyerTaskConflictDescription(task: { title: string; status: HomeBuyerTaskStatus; priority: BuyerPlanPriority; dueAt: Date | null }): string {
  if (task.status === 'COMPLETED') {
    return `"${task.title}" was already completed in another session. No further action was taken here.`;
  }
  if (task.status === 'CANCELLED') {
    return `"${task.title}" was cancelled in another session before this change could be applied.`;
  }
  if (task.status === 'NOT_NEEDED') {
    return `"${task.title}" was marked not needed in another session before this change could be applied.`;
  }
  const statusPhrase = task.status === 'IN_PROGRESS'
    ? 'is now in progress'
    : task.status === 'BLOCKED'
      ? 'is now blocked'
      : null;
  const priorityPhrase = `${task.priority.toLowerCase()} priority`;
  const duePhrase = task.dueAt ? `due ${humanDate(task.dueAt) ?? 'on an unrecorded date'}` : 'unscheduled';
  return `"${task.title}" changed in another session before this could be confirmed -- it ${statusPhrase ? `${statusPhrase}, ` : ''}is now ${priorityPhrase} and ${duePhrase}. Review its current state and try again.`;
}

export function buyerFindingConflictDescription(finding: { homeSystem: string; subsystem: string | null; buyerDisposition: string }): string {
  const label = [finding.homeSystem, finding.subsystem].filter(Boolean).join(' ');
  const dispositionLabel = BUYER_FINDING_DISPOSITION_LABELS[finding.buyerDisposition] ?? finding.buyerDisposition;
  return `"${label}" changed in another session before this could be confirmed -- it is now classified as ${dispositionLabel}. Review its current state and try again.`;
}

// Home Buyer FRD §13 — buyer closing copilot operations. Each read loads the
// same canonical Buyer Plan overview used by Buyer Closing Home
// (HomeBuyerTaskService.getClosingHomePresentation, via buyerPlanContextProvider
// so contextVersion/freshness stay consistent) and gracefully declines instead
// of guessing when the selected property has no active pre-close journey —
// mirroring buildBuyerPlanHomeActionsResult's CANDIDATE-state nudge above.
async function loadBuyerPlanContext(userId: string, propertyId: string) {
  return buyerPlanContextProvider.load({
    userId,
    propertyId,
    operationId: 'HOME_ACTIONS',
    signal: new AbortController().signal,
  });
}

/** Tasks that were meant to be finished by closing. One still open holds up the day-90 move into regular home care (ensureRecurringHandoff). */
const BEFORE_CLOSING_PHASES: ReadonlyArray<string | null> = ['EXPLORING', 'OFFER_CONTRACT', 'DUE_DILIGENCE', 'CLOSING_PREP'];
const AFTER_CLOSING_PHASES: ReadonlyArray<string | null> = ['MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'];

/** A home already owned has nothing waiting on a purchase, so it is never told to start a plan. */
const noPlanBody = (mode: string, body: string): string => (['HOMEOWNER', 'NEW_HOME'].includes(mode)
  ? 'This home is already yours and has no purchase plan, so nothing from a purchase is waiting. Your maintenance and home actions cover what comes next.' : body);

function buyerNotActiveResult(propertyId: string, contextVersion: string | null, body: string): AskOperationResult {
  return {
    status: 'NOT_APPLICABLE',
    reasonCode: 'BUYER_PLAN_NOT_ACTIVE',
    contextVersion,
    blocks: [{
      type: 'SUMMARY',
      id: 'buyer-plan-not-active',
      title: 'This property has no active Buyer Plan',
      body,
      tone: 'DEFAULT',
      actions: [],
    }],
    suggestions: [],
  };
}

const BUYER_PROFESSIONAL_BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY',
  id: 'buyer-professional-boundary',
  title: 'Confirm transaction decisions with your professionals',
  body: 'Ask is summarizing recorded plan state. Confirm legal, lending, title, insurance, inspection, funds, and settlement decisions with the responsible licensed or transaction professional.',
  severity: 'INFO',
  suggestions: [],
};

// B01 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md):
// journey.stage was already computed by the underlying service and
// returned to Ask, but buyerPlanStatusResult never read or surfaced it --
// BUY-001's own "current phase" requirement was silently unmet despite the
// data already being there. No canonical display-label helper for this
// exact 9-value BuyerJourneyStage enum existed anywhere in the backend
// (checked: currentBuyerPhase in HomeBuyerTask.service.ts maps a narrower,
// lossy 4-way subset for task-ranking purposes, not display; the frontend's
// own STAGE_LABELS in RecentOwnerTransition.tsx only covers the 4 post-close
// values). Labels chosen to read naturally in a sentence ("You're in the
// ... phase"), not as standalone badge text.
const BUYER_JOURNEY_STAGE_LABELS: Record<string, string> = {
  EXPLORING: 'Exploring',
  OFFER_CONTRACT: 'Contract',
  DUE_DILIGENCE: 'Due Diligence',
  CLOSING_PREP: 'Closing Preparation',
  CLOSED: 'Closed',
  MOVE_IN: 'Move-In',
  FIRST_30_DAYS: 'First 30 Days',
  DAYS_31_TO_90: 'Days 31-90',
  HANDED_OFF: 'Handed Off',
};

// Pure, extracted for direct unit testing (same convention as
// formatUnavailableHomeActionProducers). Falls back to a humanized raw enum
// value for any stage not yet named explicitly above.
export function buyerJourneyStageLabel(stage: string): string {
  return BUYER_JOURNEY_STAGE_LABELS[stage] ?? stage.replace(/_/g, ' ');
}

// Each continuation re-reads the authorized property. A page request carries no write authority.
function buyerPage(message: string, count: number) {
  const suffix = / · results page (\d+)$/i;
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, Number(message.match(suffix)?.[1] ?? 1)));
  const original = message.replace(suffix, '').trim();
  const prompt = original.length <= 260 ? original : 'Review Buyer Plan items';
  const filter = (number: number, label: string) => ({
    id: 'page-' + number, label, message: prompt + ' · results page ' + number, active: false,
  });
  return {
    caption: `Page ${page} of ${pages}`,
    filters: [...(page > 1 ? [filter(page - 1, 'Previous')] : []), ...(page < pages ? [filter(page + 1, 'Show more')] : [])],
    rows: <T>(rows: T[]) => rows.slice((page - 1) * 20, page * 20),
    prompt,
  };
}

async function buyerPlanStatusResult(userId: string, propertyId: string, taskId?: string | null, message = ''): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s Buyer Plan status right now.');
  const { data } = context;
  if (taskId && !data.ownership && (data.presentationMode === 'CANDIDATE' || !data.overview)) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'There is no active purchase to inspect for this property.');
  }
  if (taskId) {
    // Resolve the selection again inside this property. Never reuse the historical row as evidence.
    const task = await HomeBuyerTaskService.getTask(userId, propertyId, taskId).catch((error: { status?: number; statusCode?: number }) => {
      if (error.status === 404 || error.statusCode === 404) return null;
      throw error;
    });
    if (!task) return {
      status: 'NOT_APPLICABLE', reasonCode: 'BUYER_TASK_NO_LONGER_OPEN',
      blocks: [{ type: 'SUMMARY', id: 'buyer-plan-status-summary', title: 'This task is no longer available',
        body: 'Check the current closing deadlines to choose another task.', tone: 'CAUTION', actions: [] }], suggestions: [],
    };
    const due = humanDate(task.dueAt);
    return {
      status: 'ANSWERED', contextVersion: buyerTaskVersion(task),
      parameters: { viewState: { ...buildBuyerDeadlinesViewState(null, null), selectedTaskId: task.id } },
      blocks: [{ type: 'SUMMARY', id: 'buyer-plan-status-summary', title: task.title,
        body: [
          `${task.status.toLowerCase().replace(/_/g, ' ')} · ${due ? 'Due ' + due : 'No due date recorded'}.`,
          task.blocking ? 'Marked as blocking closing.' : 'Not marked as blocking closing.',
          task.assignedTo ? 'Assigned to ' + [task.assignedTo.firstName, task.assignedTo.lastName].filter(Boolean).join(' ') + '.' : 'Unassigned.',
          task.whyMatters || task.description,
          task.completionCriteria ? `Done when: ${task.completionCriteria}` : null,
        ].filter(Boolean).join(' '),
        tone: task.status === 'BLOCKED' ? 'CAUTION' : 'DEFAULT', actions: [] },
        { type: 'GROUPED_LIST', id: 'buyer-task-update-options', title: 'Selected task', description: 'Ask about this task or open its details.', filters: [], actions: [],
          sections: [{ id: 'selected', title: 'Current selection', count: 1, items: [buyerDeadlineTaskRow(task, task.editable ? buyerTaskItemActions((await ensurePropertyAccess(userId, propertyId)).role, Boolean(data.ownership) && BEFORE_CLOSING_PHASES.includes(task.phase)) : [])] }] },
        BUYER_PROFESSIONAL_BOUNDARY],
      suggestions: [],
    };
  }
  if (data.ownership) {
    const { stage, progress } = data.ownership;
    const tasks = (await HomeBuyerTaskService.getTasks(userId, propertyId)).filter(task =>
      task.applicability !== 'NOT_APPLICABLE' && ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(task.status));
    const ahead = tasks.filter(task => AFTER_CLOSING_PHASES.includes(task.phase));
    const left = tasks.filter(task => BEFORE_CLOSING_PHASES.includes(task.phase));
    const due = (data.ownership.daysSinceOwnershipStart ?? 0) >= 90;
    const many = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;
    const { role } = await ensurePropertyAccess(userId, propertyId);
    const shown = [...ahead, ...left];
    const page = buyerPage(message, shown.length);
    const rows = page.rows(shown);
    const blocks: AskOperationResult['blocks'] = [{
      type: 'SUMMARY', id: 'buyer-plan-status-summary', title: buyerJourneyStageLabel(stage) + ' · ' + progress.percent + '% complete',
      body: [
        ahead.length ? `Next up: ${ahead[0].title}. ${many(ahead.length, 'task is', 'tasks are')} still open for your first 90 days.` : 'Nothing is left to do for your first 90 days.',
        left.length
          ? `${many(left.length, 'task', 'tasks')} from before closing ${left.length === 1 ? 'was' : 'were'} never finished. Mark each one complete or not needed: ${due ? 'your 90 days are up, and' : 'until then,'} your open tasks can’t move into your regular home care${due ? ' until you do' : ' on day 90'}.`
          : ahead.length ? 'On day 90, anything still open moves into your regular home care.' : 'On day 90 this home moves into regular home care by itself.',
      ].join(' '),
      actions: [], tone: left.length ? 'CAUTION' : 'DEFAULT',
    }];
    const section = (id: string, title: string, all: typeof tasks) => {
      const here = rows.filter(row => all.includes(row));
      return here.length ? [{ id, title, count: all.length, items: here.map(task => buyerDeadlineTaskRow(task, task.planStatus === 'ACTIVE' ? buyerTaskItemActions(role, id === 'before-closing') : [])) }] : [];
    };
    if (shown.length) blocks.push({ type: 'GROUPED_LIST', id: 'buyer-task-update-options', title: 'Your first 90 days',
      description: page.caption, filters: page.filters, actions: [],
      sections: [...section('ownership', 'Open tasks', ahead), ...section('before-closing', 'Left from before closing', left)] });
    return { status: 'ANSWERED', blocks, contextVersion: data.contextVersion, suggestions: [], parameters: { viewState: buildBuyerDeadlinesViewState(null, null) } };
  }
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, noPlanBody(data.presentationMode, 'This purchase property does not have an active Buyer Plan yet, so there is no closing status to show. Starting a Buyer Plan is not currently available in Ask.'));
  }
  const { overview } = data;
  const remaining = Math.max(overview.journey.progress.total - overview.journey.progress.completed, 0);
  // B01 fix: surface the current phase Ask already has (overview.journey.stage)
  // rather than only counts/blockers -- falls back to the raw enum value,
  // humanized, for any stage this map doesn't yet name explicitly, so a
  // future stage addition degrades gracefully instead of showing nothing.
  const phaseLabel = buyerJourneyStageLabel(overview.journey.stage);
  const setup = buyerSetupPrompt(overview);
  const total = data.deadlineTotals?.blockers ?? overview.blockers.length;
  const nextTitle = overview.nextAction?.title?.toLowerCase() ?? '';
  const nextDomainAction = !overview.nextAction ? null
    : /insurance|coverage|policy|binder/.test(nextTitle) ? { id: 'buyer-next-insurance', label: 'Review closing insurance', message: 'Show my insurance quotes for closing', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_INSURANCE_READINESS' as const, style: 'PRIMARY' as const }
    : /loan|financing|appraisal|underwrit|mortgage|lender/.test(nextTitle) ? { id: 'buyer-next-financing', label: 'Review financing', message: 'What financing items could delay closing?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_FINANCING_READINESS' as const, style: 'PRIMARY' as const }
    : /inspection/.test(nextTitle) ? { id: 'buyer-next-inspection', label: 'Review inspection', message: 'Which inspection findings still need a decision?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_INSPECTION_REVIEW' as const, style: 'PRIMARY' as const }
    : /contract|contingency|offer/.test(nextTitle) ? { id: 'buyer-next-contract', label: 'Review contract dates', message: 'Which contract dates still need confirmation?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_CONTRACT_TIMELINE' as const, style: 'PRIMARY' as const }
    : /title|escrow|survey|hoa/.test(nextTitle) ? { id: 'buyer-next-title', label: 'Review title & escrow', message: 'What is still open with title or escrow?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_TITLE_ESCROW_READINESS' as const, style: 'PRIMARY' as const }
    : /walkthrough/.test(nextTitle) ? { id: 'buyer-next-walkthrough', label: 'Prepare final walkthrough', message: 'What is left for my final walkthrough?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_WALKTHROUGH_READINESS' as const, style: 'PRIMARY' as const }
    : /disclosure|funds|wire/.test(nextTitle) ? { id: 'buyer-next-disclosure', label: 'Review Closing Disclosure', message: 'What changed in my Closing Disclosure?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_DISCLOSURE_FUNDS_READINESS' as const, style: 'PRIMARY' as const }
    : /closing|signing/.test(nextTitle) ? { id: 'buyer-next-closing', label: 'Review closing day', message: 'What do I need for closing day?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_CLOSING_DAY_READINESS' as const, style: 'PRIMARY' as const }
    : null;
  const planActions = [
    ...(nextDomainAction ? [nextDomainAction] : []),
    { id: 'buyer-next-deadlines', label: 'See deadlines', message: 'What is due before closing?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_DEADLINES' as const, style: (nextDomainAction ? 'SECONDARY' : 'PRIMARY') as 'PRIMARY' | 'SECONDARY' },
  ];

  return {
    status: overview.blockers.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: overview.blockers.length ? 'BUYER_PLAN_HAS_BLOCKERS' : undefined,
    contextVersion: data.contextVersion,
    blocks: [
      {
        type: 'SUMMARY',
        id: 'buyer-plan-status-summary',
        title: setup?.title ?? (overview.nextAction ? `Next before closing: ${overview.nextAction.title}` : 'No open next task is currently recorded'),
        body: setup ? `${setup.body} Your plan is ${overview.journey.progress.percent}% complete.` : overview.nextAction
          ? `You're in the ${phaseLabel} phase. The Closing Plan is ${overview.journey.progress.percent}% complete with ${remaining} of ${overview.journey.progress.total} applicable pre-close tasks remaining.${total ? ` ${total} item${total === 1 ? ' needs' : 's need'} attention.` : ''}`
          : `You're in the ${phaseLabel} phase. The Buyer Plan has no executable pre-close task right now. It is ${overview.journey.progress.percent}% complete.`,
        tone: overview.blockers.length ? 'CAUTION' : 'DEFAULT',
        actions: planActions,
      },
      BUYER_PROFESSIONAL_BOUNDARY,
    ],
    suggestions: [],
  };
}

// B02 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md,
// per explicit user design decision): reuses CLOSING_HOME_LANES' own labels
// directly (a lowercased substring check against the message) rather than
// a second, independently-maintained set of regexes -- generating chip
// messages and parsing them off the SAME label text keeps the two from
// drifting apart. Returns null for "no lane phrase recognized," which the
// caller treats identically to an explicit "All" reset (both mean
// unfiltered) -- the distinction only matters for which chip renders
// `active`.
export function parseBuyerDeadlineLaneFilter(message: string, lanes: readonly { key: BuyerClosingHomeLaneKey; label: string }[]): BuyerClosingHomeLaneKey | null {
  const lowerMessage = message.toLowerCase();
  return lanes.find((lane) => lowerMessage.includes(lane.label.toLowerCase()))?.key ?? null;
}

// B02 milestone-filtering follow-up, per explicit user design decision.
// Pure, extracted for direct unit testing without a live database --
// `overview` is already-loaded data by the time this runs. DAY_30/60/90
// and CUSTOM milestones (BUYER_MILESTONE_TYPE_LANE's null bucket) have no
// lane mapping; they stay in their own always-shown "unmapped" set
// whenever a lane filter is active (so they aren't silently dropped), but
// deliberately return empty when no filter is active -- the caller's own
// unfiltered `overview.milestones` fallback already includes them once,
// and adding them again here would render every unmapped milestone twice.
export function selectBuyerDeadlineMilestones<M extends { status: string }>(
  overview: { milestones: readonly M[]; milestonesByLane: readonly { key: BuyerClosingHomeLaneKey; items: readonly M[] }[]; unmappedMilestones: readonly M[] },
  activeLaneKey: BuyerClosingHomeLaneKey | null,
): { matching: M[]; unmapped: M[] } {
  const notCompleted = (item: M) => !['COMPLETED', 'CANCELLED', 'WAIVED'].includes(item.status);
  if (!activeLaneKey) return { matching: overview.milestones.filter(notCompleted), unmapped: [] };
  const laneEntry = overview.milestonesByLane.find((lane) => lane.key === activeLaneKey);
  return {
    matching: (laneEntry?.items ?? []).filter(notCompleted),
    unmapped: overview.unmappedMilestones.filter(notCompleted),
  };
}

// B07 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md,
// per explicit user design decision): extracted so the "lane filter
// round-trips across a refresh/return" claim is directly testable without
// mocking loadBuyerPlanContext's DB access. resultId carries forward
// unchanged (or mints fresh for a genuinely new query), statusFilter is
// re-derived from this turn's parsed laneFilter every call (so a refresh
// that reissues the same lane-filtered message reproduces the same
// statusFilter), selectedTaskId is untouched by a filter change, and
// revision increments so a stale response can be detected.
export function buildBuyerDeadlinesViewState(
  priorViewState: AskViewState | null | undefined,
  laneFilter: BuyerClosingHomeLaneKey | null,
): AskViewState {
  return {
    resultId: priorViewState?.resultId ?? randomUUID(),
    domainScopePhrase: null,
    dateScopePhrase: null,
    statusFilter: laneFilter ?? 'ALL',
    selectedTaskId: priorViewState?.selectedTaskId ?? null,
    revision: (priorViewState?.revision ?? 0) + 1,
  };
}

// Buyer-closing capability-card slice (FRD v1.46). The confirmed BUYER_TASK_COMPLETE, declared on each blocking-task
// row of the deadlines list; the inline detail (BuyerTaskResultList) shows it only while the LIVE task is open.
// buyerTaskCompleteResult targets the launched task by id (launchContext.entityId), never by the message text.
export const BUYER_TASK_ITEM_ACTIONS = [
  { id: 'buyer-task-complete', label: 'Mark complete', message: 'Mark this Buyer Plan task complete.', operationId: 'BUYER_TASK_COMPLETE' },
  { id: 'buyer-task-update', label: 'Change date or assignment', message: 'Update this Buyer Plan task.', operationId: 'BUYER_TASK_UPDATE' },
] as const;

/** Only for a task left over after closing: some of what a plan asks for never applied to this purchase. */
const BUYER_TASK_NOT_NEEDED = { id: 'buyer-task-not-needed', label: 'Not needed', message: 'Mark this Buyer Plan task as not needed', operationId: 'BUYER_TASK_UPDATE' } as const;

export function buyerTaskItemActions(role: HouseholdRole, leftover = false) {
  if (role === HouseholdRole.VIEWER) return [];
  return [...BUYER_TASK_ITEM_ACTIONS, ...(leftover ? [BUYER_TASK_NOT_NEEDED] : [])].map(({ id, label, message, operationId }) => ({ id, label, message, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId }));
}

// A blocking-task row of the deadlines list: the task's identity and the declared task actions (empty for viewers). The row links to no
// page; the task opens as its own inline record (entityType BUYER_TASK).
export function buyerDeadlineTaskRow(
  task: { id: string; title: string; description: string | null; priority: string; status: string; dueAt: Date | string | null },
  actions: ReturnType<typeof buyerTaskItemActions>,
) {
  return {
    id: task.id, title: task.title, description: task.description,
    meta: [task.priority === 'NOW' ? 'Now' : task.priority, humanDate(task.dueAt ? new Date(task.dueAt) : null) ? `Due ${humanDate(new Date(task.dueAt!))}` : null].filter((value): value is string => Boolean(value)),
    status: task.status, href: null,
    entityType: 'BUYER_TASK', actions,
  };
}

async function buyerDeadlinesResult(userId: string, propertyId: string, message: string, priorViewState: AskViewState | null | undefined): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s deadlines right now.');
  const { data } = context;
  // After closing there is no closing to be due before: what is open is the first 90 days.
  if (data.ownership) return buyerPlanStatusResult(userId, propertyId, null, message);
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, noPlanBody(data.presentationMode, 'This purchase property does not have an active Buyer Plan yet, so there are no recorded closing deadlines.'));
  }
  const { overview } = data;
  const [request, search = ''] = message.split(' · search ');
  // A chip names its urgency; a typed question says it in words.
  const typed = /\b(?:overdue|past due)\b/i.test(request) ? 'Overdue' : /\b(?:next (?:seven|7) days|this week|in the next week)\b/i.test(request) ? 'Next 7 days' : 'All';
  const [phase, urgency = typed] = request.split(' · urgency ');
  const query = search.trim().slice(0, 100);
  const laneFilter = parseBuyerDeadlineLaneFilter(phase, CLOSING_HOME_LANES);
  const refine = (base: string, scope = urgency) => base + ' · urgency ' + scope + (query ? ' · search ' + query : '');
  const activeLane = laneFilter ? overview.blockersByLane.find((lane) => lane.key === laneFilter) : null;
  const activeMilestoneLane = laneFilter ? overview.milestonesByLane.find((lane) => lane.key === laneFilter) : null;
  // B02 fix (milestone-filtering follow-up, per explicit user design
  // decision): milestones now DO filter by lane, via a canonical
  // BUYER_MILESTONE_TYPE_LANE mapping owned in HomeBuyerTask.service.ts,
  // not invented here. DAY_30/60/90 and CUSTOM milestones have no lane
  // mapping (genuinely post-closing, or arbitrary) -- these stay in their
  // own always-shown "purchase-wide" section whenever a lane filter is
  // active, disclosing that explicitly rather than silently omitting or
  // mis-attributing them. Milestone counts are small and bounded (at most
  // the 18 declared BuyerMilestoneType values per property), so unlike
  // blockers/tasks (which can genuinely exceed their own cap), the
  // resulting `.length` itself -- after excluding completed ones -- is a
  // truthful count, not an understatement of a larger pre-cap total.
  const { matching, unmapped } = selectBuyerDeadlineMilestones(overview, laneFilter);
  const lane = CLOSING_HOME_LANES.find(candidate => candidate.key === laneFilter);
  const now = Date.now();
  const today = Date.parse(calendarDay(new Date(now), getAskPropertyTimezone()));
  // Midnight UTC represents a calendar day in the Buyer Plan. Timed milestones are instants.
  const remaining = (date: Date) => date.getTime() - (date.getTime() % 86400000 === 0 ? today : now);
  const matches = (title: string, due: string | Date | null, blocking = false) => {
    if (!title.toLowerCase().includes(query.toLowerCase())) return false;
    const ms = due ? remaining(new Date(due)) : Infinity;
    if (urgency === 'Overdue') return ms < 0;
    if (urgency === 'Next 7 days') return ms >= 0 && ms <= 7 * 86400000;
    if (urgency === 'Blocks closing') return blocking;
    return true;
  };
  const matchingMilestones = matching.filter(item => matches(item.label, item.dueAt));
  const allMilestonesOverdue = matchingMilestones.length > 0 && matchingMilestones.every(item => item.dueAt && remaining(new Date(item.dueAt)) < 0);
  const milestonesTitle = activeMilestoneLane ? `${activeMilestoneLane.label} milestones` : (urgency === 'Overdue' || allMilestonesOverdue) ? 'Overdue milestones' : 'Upcoming milestones';
  const unmappedMilestones = unmapped.filter(item => matches(item.label, item.dueAt));
  const tasks = (await HomeBuyerTaskService.getTasks(userId, propertyId))
    .filter(task => matches(task.title, task.dueAt, task.blocking))
    .filter(task => !['FIRST_30_DAYS', 'DAYS_31_TO_90', 'RECURRING_HOME'].includes(task.phase)
      && !['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status)
      && task.applicability !== 'NOT_APPLICABLE' && (!lane || lane.phases.includes(task.phase)))
    .sort((a, b) => (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity));
  const attention = tasks.filter(task => task.status === 'BLOCKED' || (task.dueAt &&
    (remaining(task.dueAt) < 0 || (task.blocking && remaining(task.dueAt) <= 7 * 86400000))));
  const attentionIds = new Set(attention.map(task => task.id));
  const ordinary = tasks.filter(task => task.dueAt && !attentionIds.has(task.id));
  const requestedPage = Number(phase.match(/deadlines page (\d+)/i)?.[1] ?? 1);
  const page = Math.min(Math.max(1, requestedPage), Math.max(1, Math.ceil(Math.max(ordinary.length, attention.length) / 20)));
  const start = (page - 1) * 20;
  const blockerTasks = attention.slice(start, start + 20);
  const { role } = await ensurePropertyAccess(userId, propertyId);
  const taskActions = overview.journey.status !== 'ACTIVE' || tasks.some(task => task.planStatus !== 'ACTIVE') ? [] : buyerTaskItemActions(role);
  const blockerTotal = attention.length;
  const milestoneTotal = matchingMilestones.length;
  const unmappedTotal = unmappedMilestones.length;
  const blockersTitle = activeLane ? `${activeLane.label} · needs attention` : 'Overdue, blocked or urgent';
  const tags = (due: string | Date | null, blocking = false) => {
    const difference = due ? remaining(new Date(due)) : Infinity;
    return [...(blocking ? ['Blocks closing'] : []), ...(difference < 0 ? ['Overdue'] : difference <= 7 * 86400000 ? ['Next 7 days'] : [])];
  };
  const taskRow = (task: Parameters<typeof buyerDeadlineTaskRow>[0]) => {
    const row = buyerDeadlineTaskRow(role === HouseholdRole.OWNER ? task : { ...task, description: null }, taskActions);
    return { ...row, meta: [...row.meta, ...tags(task.dueAt, tasks.find(source => source.id === task.id)?.blocking)] };
  };
  const sections = [];
  if (matchingMilestones.length) {
    sections.push({
      id: 'milestones', title: milestonesTitle, count: milestoneTotal,
      items: matchingMilestones.map((milestone) => ({
        id: milestone.id, title: milestone.label, description: null,
        meta: [...tags(milestone.dueAt), humanDate(milestone.dueAt ? new Date(milestone.dueAt) : null) ? `Due ${humanDate(new Date(milestone.dueAt!))}` : 'No date recorded'],
        status: milestone.status, href: null,
      })),
    });
  }
  if (unmappedMilestones.length) {
    sections.push({
      id: 'milestones-unmapped', title: 'Purchase-wide milestones — not affected by this filter', count: unmappedTotal,
      items: unmappedMilestones.map((milestone) => ({
        id: milestone.id, title: milestone.label, description: null,
        meta: [...tags(milestone.dueAt), humanDate(milestone.dueAt ? new Date(milestone.dueAt) : null) ? `Due ${humanDate(new Date(milestone.dueAt!))}` : 'No date recorded'],
        status: milestone.status, href: null,
      })),
    });
  }
  if (blockerTasks.length) {
    sections.push({
      id: 'blockers', title: blockersTitle, count: blockerTotal,
      items: blockerTasks.map(taskRow),
    });
  }
  if (ordinary.length > start) {
    sections.push({ id: 'upcoming', title: 'Other upcoming tasks', count: ordinary.length,
      items: ordinary.slice(start, start + 20).map(taskRow) });
  }
  const pages = Math.max(1, Math.ceil(Math.max(ordinary.length, blockerTotal) / 20));
  const pageFilter = (number: number, label: string) => ({
    id: 'page-' + number, label, message: refine(`Show ${lane?.label ?? 'all'} deadlines page ${number}`), active: false,
  });
  const viewState = buildBuyerDeadlinesViewState(priorViewState, laneFilter);
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY',
    id: 'buyer-deadlines-summary',
    title: sections.length ? 'Recorded deadlines before closing' : activeLane ? `No deadlines match ${activeLane.label}` : 'No recorded deadlines in this view',
    body: sections.length
      ? `${milestoneTotal} milestone${milestoneTotal === 1 ? '' : 's'} and ${blockerTotal} task${blockerTotal === 1 ? '' : 's'} needing attention${activeLane ? ` match ${activeLane.label}` : ''} are open. ${ordinary.length} other upcoming tasks.${unmappedMilestones.length ? ` ${unmappedTotal} additional milestone${unmappedTotal === 1 ? '' : 's'} aren't scoped to a phase and are shown separately.` : ''} Dates reflect what you or your professionals recorded, not a certified closing date.`
      : 'Check all phases and confirm unrecorded deadlines with your closing professional.',
    tone: blockerTotal ? 'CAUTION' : 'DEFAULT',
    actions: [],
  }];
  {
    if (!sections.length) sections.push({ id: 'none', title: 'No matches in this phase', count: 0, items: [] });
    blocks.push({
      type: 'GROUPED_LIST',
      // B02 fix: declared chips reuse CLOSING_HOME_LANES' own key/label
      // (same source parseBuyerDeadlineLaneFilter reads), so a chip's
      // canned message and the parser that recognizes it can never drift
      // apart into two independently-maintained lists.
      filters: [
        ...['All', 'Overdue', 'Next 7 days', 'Blocks closing'].map((scope, index) => ({
          id: 'urgency-' + index, label: ['Any urgency', 'Overdue', 'Next 7 days', 'Blocking closing'][index],
          message: refine(`Show ${lane?.label ?? 'all'} deadlines`, scope), active: urgency === scope,
        })),
        ...(page > 1 ? [pageFilter(page - 1, 'Previous')] : []),
        ...(page < pages ? [pageFilter(page + 1, 'Show more')] : []),
        { id: 'all', label: 'All', message: refine('Show all deadlines'), active: !laneFilter && page === 1 },
        ...CLOSING_HOME_LANES.map((lane) => ({ id: lane.key.toLowerCase(), label: lane.label, message: refine(`Only show ${lane.label} deadlines`), active: laneFilter === lane.key })),
      ],
      id: 'buyer-deadlines-list', title: 'Deadlines and blockers', description: sections.some(section => section.count > section.items.length)
        ? `Page ${page} of ${pages} · Up to 20 tasks per group. Counts include all matching records.`
        : 'From the Buyer Plan.', sections, actions: [],
    });
  }
  blocks.push(BUYER_PROFESSIONAL_BOUNDARY);
  return {
    status: blockerTotal ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: blockerTotal ? 'BUYER_PLAN_HAS_BLOCKERS' : undefined,
    contextVersion: data.contextVersion,
    parameters: { viewState },
    blocks,
    suggestions: [],
  };
}

async function buyerDocumentReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s document readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no transaction document readiness to review.');
  }
  const { overview } = data;
  const needingReview = overview.evidence.documentsNeedingReviewCount;
  const empty = overview.evidence.documentCount === 0;
  // Closing-day requirements are user-entered labels, not links to uploaded records.
  // Read without creating a checklist. Keep the free-form labels owner-only.
  const { role } = await ensurePropertyAccess(userId, propertyId);
  const owner = role === HouseholdRole.OWNER;
  const canChange = role !== HouseholdRole.VIEWER && overview.journey?.status !== 'PAUSED';
  const checklist = await prisma.buyerClosingDayWorkspace.findUnique({
    where: { propertyId }, select: { requiredDocumentsReady: true, requiredDocuments: owner, updatedAt: true },
  });
  const names = owner ? checklist?.requiredDocuments ?? [] : [];
  const readiness = checklist?.requiredDocumentsReady
    ? 'Marked ready in the closing-day checklist.'
    : 'Readiness has not been confirmed in the closing-day checklist.';
  const limited = empty || needingReview > 0 || !checklist?.requiredDocumentsReady;
  return {
    status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: needingReview > 0 ? 'BUYER_DOCUMENTS_NEED_REVIEW' : undefined,
    contextVersion: createHash('sha256').update(JSON.stringify([data.contextVersion, owner, canChange, checklist])).digest('hex'),
    blocks: [
      {
        type: 'SUMMARY',
        id: 'buyer-document-readiness-summary',
        title: empty ? 'No closing documents added yet' : needingReview > 0 ? `${needingReview} transaction document${needingReview === 1 ? '' : 's'} still need review` : 'Recorded transaction documents are verified',
        body: [
          `${overview.evidence.documentCount} recorded, ${overview.evidence.verifiedDocumentCount} verified, ${needingReview} awaiting review.`,
          readiness,
          names.length ? 'Check the required items below against your files. Individual uploads are not matched to the checklist.'
            : 'Confirm the required documents with your closing professional. Uploads alone cannot establish what is missing.',
        ].join(' '),
        tone: limited ? 'CAUTION' : 'DEFAULT',
        actions: [receiptFollowUpAction('DOCUMENTS'), ...(canChange ? [closingFormAction('CLOSING_BEFORE')] : [])],
      },
      {
        type: 'EVIDENCE',
        id: 'buyer-document-readiness-evidence',
        title: 'Document readiness',
        items: [
          { label: 'Recorded documents', source: 'Transaction Documents', observedAt: null },
          ...(names.length ? [{ label: 'Required for closing', source: names.join(' · '), observedAt: checklist!.updatedAt.toISOString() }] : []),
          { label: 'Verified', source: `${overview.evidence.verifiedDocumentCount} of ${overview.evidence.documentCount}`, observedAt: null },
        ],
      },
    ],
    suggestions: [],
  };
}

async function buyerInspectionReviewResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s inspection status right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no inspection to review.');
  }
  const { overview } = data;
  const openFindings = overview.evidence.openMaterialFindingCount;
  const stateLabel: Record<string, string> = {
    NOT_STARTED: 'No inspection report has been imported yet',
    PROCESSING: 'The inspection report is still processing',
    REVIEW_PENDING: 'The inspection report is imported and awaiting review',
    CONFIRMED: 'The inspection report has been confirmed',
  };
  return {
    status: openFindings > 0 ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: openFindings > 0 ? 'BUYER_INSPECTION_FINDINGS_OPEN' : undefined,
    contextVersion: data.contextVersion,
    blocks: [
      {
        type: 'SUMMARY',
        id: 'buyer-inspection-review-summary',
        title: openFindings > 0 ? `${openFindings} safety or major finding${openFindings === 1 ? '' : 's'} still need a decision` : (stateLabel[overview.evidence.inspectionState] ?? 'No open safety or major finding is recorded'),
        body: openFindings > 0
          ? 'Each finding needs a decision: seller negotiation, accepted post-close work, verified fact, or dismissed with reason. Ask can draft a decision, and nothing is recorded until you confirm it.'
          : `${overview.evidence.inspectionReportCount} inspection report${overview.evidence.inspectionReportCount === 1 ? '' : 's'} recorded for this purchase.`,
        tone: openFindings > 0 ? 'CAUTION' : 'DEFAULT',
        actions: (await ensurePropertyAccess(userId, propertyId)).role !== HouseholdRole.VIEWER ? [
          ...(overview.evidence.inspectionState === 'NOT_STARTED' ? [{
            id: 'buyer-inspection-add-report', label: 'Add inspection report', message: 'Show my closing documents', interactionType: 'START_WORKFLOW' as const,
            operationId: 'BUYER_DOCUMENT_READINESS' as const, style: 'PRIMARY' as const,
          }] : []),
          {
            id: SETUP_ACTION_IDS.INSPECTION_PLAN, label: 'Update my inspection plan', message: SETUP_MESSAGES.INSPECTION_PLAN, interactionType: 'START_WORKFLOW' as const,
            operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style: 'SECONDARY' as const,
          },
        ] : [],
      },
      BUYER_PROFESSIONAL_BOUNDARY,
    ],
    suggestions: [],
  };
}

export function buyerTaskVersion(task: { id: string; status: HomeBuyerTaskStatus; userEditedAt: Date | null }): string {
  return createHash('sha256').update(JSON.stringify({ id: task.id, status: task.status, userEditedAt: task.userEditedAt })).digest('hex');
}

function lockedPlan(): AskOperationResult {
  return { status: 'BLOCKED', reasonCode: 'BUYER_PLAN_LOCKED', suggestions: [], blocks: [{
    type: 'SUMMARY', id: 'buyer-plan-status-summary', title: 'This purchase is read-only',
    body: 'For a paused purchase, the owner can choose Resume purchase before editing tasks.', tone: 'CAUTION', actions: [],
  }] };
}

async function buyerTaskCompleteResult(userId: string, propertyId: string, message: string, sourceExecutionId?: string | null, launchedTaskId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-complete-permission', title: 'A contributor or owner needs to complete this task',
        body: 'Completing a Buyer Plan task changes the shared closing record. Viewers can review the plan but cannot change it.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }

  const allTasks = await HomeBuyerTaskService.getTasks(userId, propertyId);
  if (allTasks.some(task => task.planStatus && task.planStatus !== 'ACTIVE')) return lockedPlan();
  const openTasks = allTasks.filter((task) => !['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status) && task.applicability !== 'NOT_APPLICABLE');
  if (!openTasks.length) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'NO_OPEN_BUYER_TASKS',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-complete-empty', title: 'No open Buyer Plan task is available to complete',
        body: 'No pending, in-progress, or blocked task is recorded for this purchase. Ask will not create a completion without a task.',
        tone: 'DEFAULT', actions: [],
      }],
      suggestions: [],
    };
  }
  // FRD v1.46: a row action names its task by id. It must never fall through to text matching or to "the only open
  // task", which would propose completing a different task than the one clicked.
  if (launchedTaskId && !openTasks.some((task) => task.id === launchedTaskId)) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'BUYER_TASK_NO_LONGER_OPEN',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-complete-not-open', title: 'This Buyer Plan task is no longer open',
        body: 'It was completed, marked not needed, or removed after this list was shown. Nothing was changed.',
        tone: 'DEFAULT', actions: [],
      }],
      suggestions: [],
    };
  }
  const matched = launchedTaskId
    ? openTasks.find((task) => task.id === launchedTaskId)!
    : matchBuyerTask(buyerTaskSubjectFromMessage(message), openTasks);
  if (!matched) {
    const page = buyerPage(message, openTasks.length);
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'BUYER_TASK_SELECTION_REQUIRED',
      blocks: [{
        type: 'GROUPED_LIST', filters: page.filters, id: 'buyer-task-update-options', title: 'Choose the Buyer Plan task to complete',
        description: 'Select a task to review before marking it complete.',
        sections: [{ id: 'tasks', title: 'Open tasks', count: openTasks.length,
          items: page.rows(openTasks).map(task => buyerDeadlineTaskRow(task, buyerTaskItemActions(access.role).filter(action => action.id === 'buyer-task-complete'))) }],
        actions: [],
      }],
      suggestions: [],
    };
  }

  const confirmationVersion = 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_TASK_COMPLETION_CONFIRMATION_REQUIRED', contextVersion: buyerTaskVersion(matched),
    parameters: {
      buyerTaskId: matched.id,
      buyerTaskTitle: matched.title,
      buyerTaskVersion: buyerTaskVersion(matched),
      // B03 fix: carried to confirm-time so the source list (if this came
      // from a row action) can be refreshed in place after the completion
      // succeeds -- see confirmBuyerTaskComplete, mirroring B04's own
      // BUYER_TASK_UPDATE pattern.
      sourceExecutionId: sourceExecutionId ?? null,
      confirmationVersion,
      confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{
      type: 'SUMMARY', id: 'buyer-task-complete-review', title: `Review completion for ${matched.title}`,
      body: 'No status has changed yet. Confirming records a user attestation on this Buyer Plan task.',
      tone: 'DEFAULT', actions: [],
    }],
    confirmation: {
      confirmationId: `buyer-task-complete-${matched.id}-${confirmationVersion}`,
      version: confirmationVersion,
      title: 'Mark this Buyer Plan task complete?',
      description: 'This records completion in the Buyer Plan and updates closing readiness.',
      fields: [
        { label: 'Task', value: matched.title },
        { label: 'Current status', value: matched.status.toLowerCase().replace(/_/g, ' ') },
        { label: 'Completion method', value: 'User attestation' },
      ],
      editableFields: [], confirmLabel: 'Mark complete',
      consentText: 'I confirm this task was completed and authorize updating the shared Buyer Plan.',
      expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

export function extractBuyerTaskTitle(message: string): string | null {
  return buyerTaskTitleFromMessage(message);
}

async function buyerTaskCreateResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-create-permission', title: 'A contributor or owner needs to add this task',
        body: 'Adding a task changes the shared Buyer Plan. Viewers can review the plan but cannot change it.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  // A closing task belongs to a Buyer Plan. HomeBuyerTaskService.createTask would create a buyer checklist on any property, so the plan must
  // already be active here: without one this answers with the not-active explanation and writes nothing.
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s Buyer Plan right now, so no closing task was added. Nothing has changed.');
  if (context.data.presentationMode === 'CANDIDATE' || !context.data.overview) {
    return buyerNotActiveResult(propertyId, context.data.contextVersion, 'This property does not have an active Buyer Plan yet, so there is no closing plan to add a task to. Starting a Buyer Plan is not currently available in Ask. Nothing has changed.');
  }
  if (context.data.overview.journey?.status && context.data.overview.journey.status !== 'ACTIVE') return lockedPlan();
  const title = extractBuyerTaskTitle(message);
  if (!title) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'BUYER_TASK_TITLE_REQUIRED',
      ...durableFreeTextClarification('BUYER_TASK_CREATE', 'What should this closing checklist item be called?'),
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-create-title', title: 'Name the closing checklist item', body: 'Nothing has been created yet. Name the task, then review it before it is saved.',
        tone: 'DEFAULT', actions: [],
      }],
      suggestions: [],
    };
  }
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } });
  const dueAt = extractMaintenanceDueDate(message, new Date(), safeTimezone(property?.timezone));
  const confirmationVersion = 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_TASK_CREATE_CONFIRMATION_REQUIRED',
    parameters: {
      buyerTaskTitle: title,
      buyerTaskDueAt: dueAt ?? null,
      confirmationVersion,
      confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{
      type: 'SUMMARY', id: 'buyer-task-create-review', title: 'Review this closing checklist item',
      body: 'No task has been created yet. Confirm below or cancel without saving.',
      tone: 'DEFAULT', actions: [],
    }],
    confirmation: {
      confirmationId: `buyer-task-create-${propertyId}-${confirmationVersion}`,
      version: confirmationVersion,
      title: 'Add this closing checklist item?',
      description: 'This adds one pending task to this purchase’s Buyer Plan.',
      fields: [
        { label: 'Task', value: title },
        { label: 'Due', value: dueAt ?? 'Not scheduled' },
      ],
      editableFields: [], confirmLabel: 'Add task',
      consentText: 'I confirm these details are correct and authorize adding this task to the shared Buyer Plan.',
      expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function buyerTaskUpdateResult(userId: string, propertyId: string, message: string, sourceExecutionId?: string | null, launchedTaskId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-task-update-permission', title: 'A contributor or owner needs to update this task',
        body: 'Updating a task changes the shared Buyer Plan. Viewers can review the plan but cannot change it.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  const [allTasks, members] = await Promise.all([
    HomeBuyerTaskService.getTasks(userId, propertyId),
    prisma.householdMember.findMany({ where: { propertyId }, include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } }),
  ]);
  if (allTasks.some(task => task.planStatus && task.planStatus !== 'ACTIVE')) return lockedPlan();
  const openTasks = allTasks.filter((task) => ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(task.status) && task.applicability !== 'NOT_APPLICABLE');
  const matched = launchedTaskId
    ? openTasks.find(task => task.id === launchedTaskId)
    : matchBuyerTask(buyerTaskSubjectFromMessage(message), openTasks);
  if (!openTasks.length || (launchedTaskId && !matched)) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'BUYER_TASK_NO_LONGER_OPEN',
      blocks: [{ type: 'SUMMARY', id: 'buyer-task-update-value', title: 'No matching open task',
        body: 'Check the latest Buyer Plan before trying again. Nothing was changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  if (!matched) {
    const page = buyerPage(message, openTasks.length);
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'BUYER_TASK_SELECTION_REQUIRED',
      ...durableFreeTextClarification('BUYER_TASK_UPDATE', 'Which Buyer Plan task should change?'),
      blocks: [{
        type: 'GROUPED_LIST', filters: page.filters, id: 'buyer-task-update-options', title: 'Choose the task to change',
        description: 'Select a task to review its current details and choose a new date or assignment. Nothing has changed.',
        sections: [{ id: 'tasks', title: 'Buyer Plan tasks', count: openTasks.length, items: page.rows(openTasks).map((task) => ({
          id: task.id, title: task.title, description: task.dueAt ? `Due ${humanDate(task.dueAt)}` : 'No due date',
          meta: [task.priority, task.status], status: task.status, href: null, entityType: 'BUYER_TASK',
          actions: buyerTaskItemActions(access.role).filter(action => action.id === 'buyer-task-update').map(action => ({ ...action, message: page.prompt })),
        })) }], actions: [],
      }], suggestions: [],
    };
  }
  const action = buyerTaskUpdateActionFromMessage(message.split(/\s+to\s+/i)[0]);
  if (!action) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'BUYER_TASK_UPDATE_VALUE_REQUIRED',
      ...durableFreeTextClarification('BUYER_TASK_UPDATE', `What should change for ${matched.title}?`),
      blocks: [{ type: 'SUMMARY', id: 'buyer-task-update-value', title: `What should change for ${matched.title}?`, body: 'Ask can reschedule it (include a date such as YYYY-MM-DD) or assign or unassign it. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } });
  const dueDate = action === 'RESCHEDULE' ? extractMaintenanceDueDate(message, new Date(), safeTimezone(property?.timezone)) : undefined;
  const assigneeText = message.match(/\b(?:assign|reassign)\b.*\bto\s+([^,;]+?)[.!?]*\s*$/i)?.[1]?.trim().toLowerCase();
  const matches = action === 'ASSIGN' && assigneeText
    ? members.filter(member => [member.user.email, member.user.firstName, member.displayName, `${member.user.firstName ?? ''} ${member.user.lastName ?? ''}`.trim()]
      .some(value => value?.toLowerCase() === assigneeText))
    : [];
  const assignee = matches.length === 1 ? matches[0] : null;
  if ((action === 'RESCHEDULE' && !dueDate) || (action === 'ASSIGN' && !assignee)) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'BUYER_TASK_UPDATE_VALUE_REQUIRED',
      ...durableFreeTextClarification('BUYER_TASK_UPDATE', `What should change for ${matched.title}?`),
      blocks: [{ type: 'SUMMARY', id: 'buyer-task-update-value', title: `What should change for ${matched.title}?`, body: action === 'RESCHEDULE'
        ? 'Include a date such as YYYY-MM-DD.'
        : 'Name an active household member or use their email address.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const actionLabel = action === 'UNASSIGN' ? 'unassign' : action === 'ASSIGN' ? 'assign' : action === 'RESCHEDULE' ? 'reschedule' : 'update';
  const notNeeded = action === 'NOT_NEEDED';
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_TASK_UPDATE_CONFIRMATION_REQUIRED', contextVersion: buyerTaskVersion(matched),
    parameters: {
      buyerTaskId: matched.id, buyerTaskAction: action,
      buyerTaskDueAt: dueDate ?? null,
      buyerTaskAssigneeUserId: action === 'ASSIGN' ? assignee!.userId : action === 'UNASSIGN' ? null : undefined,
      buyerTaskVersion: buyerTaskVersion(matched),
      // B04 fix: carried to confirm-time so the source list (if this came
      // from a row action, or the homeowner is viewing a filtered Buyer
      // Plan list) can be refreshed in place after the mutation succeeds --
      // see confirmBuyerTaskUpdate, mirroring MAINT-005/A12's own pattern.
      sourceExecutionId: sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'buyer-task-update-review', title: notNeeded ? 'Mark this task not needed?' : `Review this ${actionLabel}`, body: 'No shared Buyer Plan record has changed yet.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `buyer-task-update-${matched.id}-1`, version: 1, title: notNeeded ? `Mark ${matched.title} as not needed?` : `${actionLabel.charAt(0).toUpperCase()}${actionLabel.slice(1)} ${matched.title}?`,
      description: 'This command writes through the Buyer Plan and preserves closing readiness.',
      // B04 fix: RESCHEDULE previously showed only the new date, with no
      // current-value disclosure at all, and an unconditional
      // editableFields: [] -- weaker than MAINTENANCE_TASK_UPDATE's own
      // reference implementation, confirmed by direct comparison of the two
      // functions. Now mirrors it exactly: the current due date is shown as
      // a plain field, and the proposed new date is represented only via
      // editableFields (not duplicated here as read-only text), matching
      // CONF-002/CONF-003's shape and the same "old/new date disclosed"
      // standard Maintenance already meets.
      fields: [{ label: 'Task', value: matched.title }, { label: 'Action', value: notNeeded ? 'Mark as not needed' : actionLabel },
        ...(action === 'RESCHEDULE' ? [{ label: 'Current due date', value: humanDate(matched.dueAt) ?? 'Not scheduled' }] : []),
        ...(action !== 'RESCHEDULE' && dueDate ? [{ label: 'New due date', value: dueDate }] : []),
        ...(assignee ? [{ label: 'Assignee', value: assignee.user.email }] : [])],
      editableFields: action === 'RESCHEDULE' && dueDate ? [{ key: 'dueAt', label: 'New due date', type: 'DATE' as const, value: dueDate }] : [],
      confirmLabel: notNeeded ? 'Mark not needed' : `Confirm ${actionLabel}`, consentText: notNeeded ? 'This task doesn’t apply to this purchase.' : `I authorize this ${actionLabel} of the shared Buyer Plan.`, expiresAt: expiresAt.toISOString(),
    }, suggestions: [],
  };
}

async function buyerMoveStatusResult(userId: string, propertyId: string, message = ''): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s move status right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || (!data.overview && !data.ownership)) {
    return buyerNotActiveResult(propertyId, data.contextVersion, noPlanBody(data.presentationMode, 'This purchase property does not have an active Buyer Plan yet, so there is no move status to review.'));
  }
  // Free-form task descriptions are owner-only (owner policy 2026-11-12): they cannot be guaranteed free of financing, contract, contact or access details. Structured status, priority and due date stay shared.
  const moveRole = (await ensurePropertyAccess(userId, propertyId)).role;
  const moveOwner = moveRole === HouseholdRole.OWNER;
  const allTasks = await HomeBuyerTaskService.getTasks(userId, propertyId);
  const moveTasks = allTasks.filter((task) => task.taskType === 'MOVE' && !['CANCELLED', 'NOT_NEEDED'].includes(task.status) && task.applicability !== 'NOT_APPLICABLE');
  const completed = moveTasks.filter((task) => task.status === 'COMPLETED').length;
  const open = moveTasks.filter((task) => !['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status));
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY',
    id: 'buyer-move-status-summary',
    title: moveTasks.length ? `${completed} of ${moveTasks.length} move tasks complete` : 'No move tasks are generated yet',
    body: moveTasks.length
      ? `${open.length} move task${open.length === 1 ? '' : 's'} still open for this purchase.`
      : 'Moving Concierge has not generated move tasks for this purchase yet. Generated tasks appear directly in the Buyer Plan.',
    tone: open.length ? 'CAUTION' : 'DEFAULT',
    actions: [],
  }];
  if (open.length) {
    const page = buyerPage(message, open.length);
    const today = Date.parse(calendarDay(new Date(), getAskPropertyTimezone()));
    blocks.push({
      type: 'GROUPED_LIST', filters: page.filters, id: 'buyer-move-status-tasks', title: 'Open move tasks',
      description: page.caption,
      sections: [{ id: 'move-tasks', title: 'Move', count: open.length, items: page.rows(open).map((task) => {
        const overdue = Boolean(task.dueAt && task.dueAt.getTime() < today);
        return {
          id: task.id, title: task.title, entityType: 'BUYER_TASK', actions: task.planStatus === 'ACTIVE' ? buyerTaskItemActions(moveRole) : [], description: moveOwner ? task.description : null,
          meta: [overdue ? 'Overdue' : (task.priority === 'NOW' ? 'Now' : task.priority), task.dueAt ? `Due ${humanDate(task.dueAt)}` : null].filter((value): value is string => Boolean(value)),
          status: overdue ? 'OVERDUE' : task.status, href: null,
        };
      }) }],
      actions: [],
    });
  }
  return {
    status: 'ANSWERED',
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

const OWNER_DETAIL_NOTE = 'Details are available to the property owner.';
const OWNER_AMOUNTS_NOTE = 'Amounts are available to the property owner.';
/** The earliest of a set of ISO due dates, or null. Dates are shared; the labels they belong to are not. */
function nextDueDate(values: ReadonlyArray<string | Date | null | undefined>): Date | null {
  const dates = values.filter((v): v is string | Date => Boolean(v)).map((v) => new Date(v)).filter((d) => !Number.isNaN(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
  return dates[0] ?? null;
}

async function buyerFinancingReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s financing readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no financing readiness to review.');
  }
  const readinessData = await BuyerPurchaseLenderReadinessService.get(userId, propertyId);
  if (readinessData.purchasePath === 'CASH') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'BUYER_FINANCING_NOT_APPLICABLE',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-financing-cash', title: 'This purchase is recorded as a cash purchase',
        body: 'No lender, appraisal, or underwriting steps apply. Financing readiness tracking is for financed purchases only.',
        tone: 'DEFAULT', actions: [],
      }],
      suggestions: [],
    };
  }
  if (readinessData.purchasePath === 'UNKNOWN' || !readinessData.readiness) {
    const canChoosePath = (await ensurePropertyAccess(userId, propertyId)).role !== HouseholdRole.VIEWER;
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'BUYER_FINANCING_NOT_RECORDED',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-financing-unrecorded', title: 'Purchase financing has not been recorded yet',
        body: 'Record whether this purchase is financed or cash, then select a confirmed Loan Estimate to track appraisal and underwriting readiness.',
        tone: 'CAUTION',
        actions: [
          ...(canChoosePath ? [{
            id: SETUP_ACTION_IDS.PATH_SET, label: 'Choose how I’m paying', message: SETUP_MESSAGES.PATH_SET,
            interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style: 'PRIMARY' as const,
          }] : []),
          {
            id: 'buyer-financing-review-loan-estimates', label: 'Review loan estimates', message: 'Show my loan estimates',
            interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_LOAN_ESTIMATES' as const, style: (canChoosePath ? 'SECONDARY' : 'PRIMARY') as 'PRIMARY' | 'SECONDARY',
          },
        ],
      }],
      suggestions: [],
    };
  }
  const readiness = readinessData.readiness as unknown as { appraisalStatus: string; underwritingStatus: string; clearToCloseRecordedAt: string | null; conditions: Array<{ id: string; title: string; notes: string | null; dueAt: string | null; blocking: boolean; status: string }> };
  const blockingConditions = readiness.conditions.filter((condition) => condition.blocking && !['SATISFIED', 'WAIVED'].includes(condition.status));
  const role = (await ensurePropertyAccess(userId, propertyId)).role;
  const canChange = role !== HouseholdRole.VIEWER;
  const isOwner = role === HouseholdRole.OWNER;
  const unresolvedConditions = readiness.conditions.filter((condition) => closingItemUpdatable('LENDER', condition.status)).sort((left, right) => Number(right.blocking) - Number(left.blocking));
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-financing-summary',
    title: blockingConditions.length ? `${blockingConditions.length} lender condition${blockingConditions.length === 1 ? '' : 's'} still block closing` : 'No blocking lender condition is currently open',
    body: `Appraisal: ${readiness.appraisalStatus.toLowerCase().replace(/_/g, ' ')}. Underwriting: ${readiness.underwritingStatus.toLowerCase().replace(/_/g, ' ')}.${readiness.clearToCloseRecordedAt ? ' Clear-to-close is recorded.' : ' Clear-to-close is not yet recorded.'}`,
    tone: blockingConditions.length ? 'CAUTION' : 'DEFAULT',
    actions: canChange ? [closingItemSummaryAction('LENDER_ADD', 'Add a lender condition'), closingItemSummaryAction('LENDER_APPRAISAL', 'Update appraisal status'), closingItemSummaryAction('LENDER_UNDERWRITING', 'Update underwriting status')] : [],
  }];
  // Owner policy 2026-11-12: lender-condition status and due dates are shared; titles and free-form notes are owner-only. A non-owner gets counts and the next due date, built without ever reading the title or notes into a block.
  if (!isOwner && unresolvedConditions.length) {
    const next = nextDueDate(unresolvedConditions.map((condition) => condition.dueAt));
    blocks[0] = { ...blocks[0], body: `${(blocks[0] as { body: string }).body} ${unresolvedConditions.length} lender condition${unresolvedConditions.length === 1 ? ' remains' : 's remain'} open${next ? `; the next is due ${humanDate(next)}` : ''}. ${OWNER_DETAIL_NOTE}` } as typeof blocks[0];
  }
  if (isOwner && unresolvedConditions.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-financing-conditions', title: blockingConditions.length ? 'Lender conditions, blocking first' : 'Open lender conditions', description: 'From the recorded lender readiness.',
      sections: [{ id: 'conditions', title: 'Conditions', count: unresolvedConditions.length, items: unresolvedConditions.slice(0, 10).map((condition) => ({
        id: condition.id, title: condition.title, description: condition.notes,
        meta: [condition.blocking ? 'Holds up closing' : null, condition.dueAt ? `Due ${humanDate(new Date(condition.dueAt))}` : null].filter((value): value is string => Boolean(value)),
        status: condition.status, href: null, entityType: CLOSING_ITEM_ENTITY_TYPES.LENDER,
        actions: canChange ? [closingItemRowAction('LENDER_UPDATE', 'Update where it stands')] : [],
      })) }], collection: boundedCollection(unresolvedConditions, 10), actions: [],
    });
  }
  blocks.push(BUYER_PROFESSIONAL_BOUNDARY);
  return {
    status: blockingConditions.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: blockingConditions.length ? 'BUYER_FINANCING_HAS_BLOCKERS' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerTitleEscrowReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s title and escrow readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no title or escrow readiness to review.');
  }
  const titleData = await BuyerTitleEscrowService.get(userId, propertyId);
  const titleContactActions = (await ensurePropertyAccess(userId, propertyId)).role !== HouseholdRole.VIEWER ? [{
    id: SETUP_ACTION_IDS.TITLE_CONTACT, label: titleData.contact ? 'Update the title or escrow contact' : 'Add the title or escrow contact', message: SETUP_MESSAGES.TITLE_CONTACT,
    interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style: (!titleData.workspace ? 'PRIMARY' : 'SECONDARY') as 'PRIMARY' | 'SECONDARY',
  }, {
    id: SETUP_ACTION_IDS.TITLE_FILES, label: 'Attach title, survey or HOA records', message: SETUP_MESSAGES.TITLE_FILES,
    interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style: 'SECONDARY' as const,
  }] : [];
  if (!titleData.workspace) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'BUYER_TITLE_ESCROW_NOT_RECORDED',
      blocks: [{ type: 'SUMMARY', id: 'buyer-title-unrecorded', title: 'Title and escrow readiness has not been recorded yet', body: 'Add the responsible title, attorney, or escrow contact to start tracking readiness.', tone: 'CAUTION', actions: titleContactActions }],
      suggestions: [],
    };
  }
  const workspace = titleData.workspace as unknown as { titleReviewStatus: string; closingAppointmentAt: string | null; issues: Array<{ id: string; title: string; dueAt: string | null; blocking: boolean; status: string }> };
  const openBlockingIssues = workspace.issues.filter((issue) => issue.blocking && !['RESOLVED', 'WAIVED'].includes(issue.status));
  const role = (await ensurePropertyAccess(userId, propertyId)).role;
  const canChange = role !== HouseholdRole.VIEWER;
  const isOwner = role === HouseholdRole.OWNER;
  const openIssues = workspace.issues.filter((issue) => closingItemUpdatable('TITLE', issue.status)).sort((left, right) => Number(right.blocking) - Number(left.blocking));
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-title-summary',
    title: openBlockingIssues.length ? `${openBlockingIssues.length} title/escrow issue${openBlockingIssues.length === 1 ? '' : 's'} still block closing` : 'No blocking title or escrow issue is currently open',
    body: `Title review: ${workspace.titleReviewStatus.toLowerCase().replace(/_/g, ' ')}.${workspace.closingAppointmentAt ? ` Closing appointment recorded for ${humanDate(new Date(workspace.closingAppointmentAt))}.` : ' No closing appointment recorded yet.'}`,
    tone: openBlockingIssues.length ? 'CAUTION' : 'DEFAULT',
    actions: canChange ? [closingItemSummaryAction('TITLE_ADD', 'Add a title or escrow issue'), ...titleContactActions] : [],
  }];
  // Title/escrow issue titles and descriptions are owner-only (title and ownership details). Non-owners get counts, status and ordinary dates.
  if (!isOwner && openIssues.length) {
    const next = nextDueDate(openIssues.map((issue) => issue.dueAt));
    blocks[0] = { ...blocks[0], body: `${(blocks[0] as { body: string }).body} ${openIssues.length} title or escrow issue${openIssues.length === 1 ? ' remains' : 's remain'} open${next ? `; the next is due ${humanDate(next)}` : ''}. ${OWNER_DETAIL_NOTE}` } as typeof blocks[0];
  }
  if (isOwner && openIssues.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-title-issues', title: openBlockingIssues.length ? 'Title/escrow issues, blocking first' : 'Open title/escrow issues', description: 'From the recorded title and escrow workspace.',
      sections: [{ id: 'issues', title: 'Issues', count: openIssues.length, items: openIssues.slice(0, 10).map((issue) => ({
        id: issue.id, title: issue.title, description: null,
        meta: [issue.blocking ? 'Holds up closing' : null, issue.dueAt ? `Due ${humanDate(new Date(issue.dueAt))}` : null].filter((value): value is string => Boolean(value)),
        status: issue.status, href: null, entityType: CLOSING_ITEM_ENTITY_TYPES.TITLE,
        actions: canChange ? [closingItemRowAction('TITLE_UPDATE', 'Update where it stands')] : [],
      })) }], collection: boundedCollection(openIssues, 10), actions: [],
    });
  }
  blocks.push(BUYER_PROFESSIONAL_BOUNDARY);
  return {
    status: openBlockingIssues.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: openBlockingIssues.length ? 'BUYER_TITLE_ESCROW_HAS_BLOCKERS' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerWalkthroughReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s walkthrough readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no walkthrough to prepare.');
  }
  const walkthroughRole = (await ensurePropertyAccess(userId, propertyId)).role;
  const canChange = walkthroughRole !== HouseholdRole.VIEWER;
  const walkthroughOwner = walkthroughRole === HouseholdRole.OWNER; // observation notes are free-form: owner-only
  const walkthroughData = await BuyerWalkthroughService.get(userId, propertyId);
  type WalkthroughView = {
    scheduledAt: string | null; completedAt: string | null;
    observations: Array<{ id: string; area: string; category: string; status: string; notes: string | null }>;
    issues: Array<{ id: string; title: string; blocking: boolean; status: string; sourceObservationId: string | null }>;
  };
  const workspace = walkthroughData.workspace as unknown as WalkthroughView | null;
  // The Final Walkthrough controls (FRD v1.345): declared actions on this answer; the commands re-check everything.
  const summaryAction = (kind: WalkthroughKind, labelText: string, style: 'PRIMARY' | 'SECONDARY') => ({
    id: WALKTHROUGH_ACTION_IDS[kind], label: labelText, message: WALKTHROUGH_MESSAGES[kind], interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_WALKTHROUGH_COMMAND' as const, style,
  });
  const rowAction = (kind: WalkthroughKind, labelText: string, style: 'PRIMARY' | 'SECONDARY') => ({
    id: WALKTHROUGH_ACTION_IDS[kind], label: labelText, message: WALKTHROUGH_MESSAGES[kind], interactionType: 'MUTATE_RECORD' as const, operationId: 'BUYER_WALKTHROUGH_COMMAND' as const, style,
  });
  const summaryActions = canChange ? (
    !workspace
      ? [
        summaryAction('WORKSPACE', 'Schedule walkthrough', 'PRIMARY'),
        summaryAction('OBSERVATION_ADD', 'Record an observation', 'SECONDARY'),
      ]
      : [
        summaryAction('OBSERVATION_ADD', 'Record an observation', 'PRIMARY'),
        summaryAction('WORKSPACE', 'Update the plan', 'SECONDARY'),
        ...(!workspace.completedAt && walkthroughCompletionBlockers(workspace as never).length === 0 ? [summaryAction('COMPLETE', 'Mark the walkthrough complete', 'SECONDARY')] : []),
      ]
  ) : [];
  if (!workspace) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'BUYER_WALKTHROUGH_NOT_SCHEDULED',
      blocks: [{ type: 'SUMMARY', id: 'buyer-walkthrough-unscheduled', title: 'The final walkthrough has not been scheduled yet', body: 'Schedule the walkthrough close to closing and record attendees before it happens.', tone: 'CAUTION', actions: summaryActions }],
      suggestions: [],
    };
  }
  // An issue is open until it is routed to a professional, resolved or accepted as is (the page's own completion rule).
  const openIssues = workspace.issues.filter((issue) => issue.status === 'OPEN');
  const withIssue = new Set(workspace.issues.map((issue) => issue.sourceObservationId).filter(Boolean));
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-walkthrough-summary',
    title: openIssues.length ? `${openIssues.length} walkthrough issue${openIssues.length === 1 ? '' : 's'} still unresolved` : (workspace.completedAt ? 'The final walkthrough is complete with no open issues' : 'The final walkthrough is in progress with no open issues'),
    body: workspace.scheduledAt ? `Scheduled for ${humanDate(new Date(workspace.scheduledAt))}.` : 'No walkthrough date is recorded yet.',
    tone: openIssues.length ? 'CAUTION' : 'DEFAULT',
    actions: summaryActions,
  }];
  if (workspace.observations.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-walkthrough-observations', title: 'What you have checked', description: 'Recorded for the final walkthrough.',
      sections: [{ id: 'observations', title: 'Observations', count: workspace.observations.length, items: workspace.observations.slice(0, 25).map((observation) => ({
        id: observation.id, title: observation.area, description: walkthroughOwner ? observation.notes : null, meta: [WALKTHROUGH_OBSERVATION_CATEGORY_LABELS[observation.category] ?? observation.category],
        status: OBSERVATION_STATUS_LABELS[observation.status] ?? observation.status, href: null, entityType: WALKTHROUGH_ENTITY_TYPES.OBSERVATION,
        actions: canChange ? observationKinds(observation, withIssue.has(observation.id), Boolean(workspace.completedAt)).map((kind) => rowAction(kind, kind === 'OBSERVATION_REVIEW' ? 'Record the result' : 'Record an issue', kind === 'OBSERVATION_REVIEW' ? 'SECONDARY' : 'PRIMARY')) : [],
      })) }], collection: boundedCollection(workspace.observations, 25), actions: [],
    });
  }
  if (workspace.issues.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-walkthrough-issues', title: 'Walkthrough issues', description: 'From the recorded walkthrough.',
      sections: [{ id: 'issues', title: 'Issues', count: workspace.issues.length, items: workspace.issues.slice(0, 15).map((issue) => ({
        id: issue.id, title: issue.title, description: null, meta: issue.blocking ? ['Holds up closing'] : [], status: ISSUE_STATUS_LABELS[issue.status] ?? issue.status, href: null,
        entityType: WALKTHROUGH_ENTITY_TYPES.ISSUE,
        actions: canChange ? issueKinds(issue).map(() => rowAction('ISSUE_UPDATE', 'Record what is being done', 'PRIMARY')) : [],
      })) }], collection: boundedCollection(workspace.issues, 15), actions: [],
    });
  }
  blocks.push({ type: 'BOUNDARY', id: 'buyer-walkthrough-boundary', title: 'Route unresolved issues to your professional', body: 'ContractToCozy does not tell you to close, delay, or withhold funds. Confirm unresolved walkthrough issues with your agent, attorney, or closing professional.', severity: 'INFO', suggestions: [] });
  return {
    status: openIssues.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: openIssues.length ? 'BUYER_WALKTHROUGH_HAS_ISSUES' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerDisclosureFundsReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s Closing Disclosure and funds readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no Closing Disclosure to review.');
  }
  let disclosureData: Awaited<ReturnType<typeof BuyerClosingDisclosureService.get>>;
  try {
    disclosureData = await BuyerClosingDisclosureService.get(userId, propertyId);
  } catch (error: unknown) {
    const code = (error as { code?: string; statusCode?: number })?.code;
    if (code === 'CLOSING_DISCLOSURE_REQUIRES_SELECTED_LOAN_ESTIMATE') {
      return {
        status: 'READY_WITH_LIMITATIONS',
        reasonCode: 'CLOSING_DISCLOSURE_REQUIRES_SELECTED_LOAN_ESTIMATE',
        contextVersion: data.contextVersion,
        blocks: [{
          type: 'SUMMARY',
          id: 'buyer-disclosure-needs-loan-estimate',
          title: 'Confirm a Loan Estimate first',
          body: 'You’ll need a confirmed Loan Estimate (or a recorded cash purchase) before Cozy can compare your Closing Disclosure figures.',
          tone: 'CAUTION',
          actions: [
            { id: 'buyer-cd-add-loan-estimate', label: 'Review loan estimates', message: 'Show my loan estimates', interactionType: 'START_WORKFLOW', operationId: 'BUYER_LOAN_ESTIMATES', style: 'PRIMARY' },
            { id: 'buyer-cd-review-financing', label: 'Review financing', message: 'What financing items could delay closing?', interactionType: 'START_WORKFLOW', operationId: 'BUYER_FINANCING_READINESS', style: 'SECONDARY' },
          ],
        }, BUYER_PROFESSIONAL_BOUNDARY],
        suggestions: [],
      };
    }
    throw error;
  }
  const workspace = disclosureData.workspace as unknown as { fundsReady: boolean; instructionsVerified: boolean; questionsResolved: boolean; updatedAt: Date | string; revisions: Array<{ status: string }> } | null;
  // Closing Disclosure controls (FRD v1.351): declared actions; the command re-checks everything and keeps per-figure confirmation and the wire safeguards.
  const canChange = (await ensurePropertyAccess(userId, propertyId)).role !== HouseholdRole.VIEWER;
  const cdAction = (kind: CdKind, labelText: string) => ({
    id: CD_ACTION_IDS[kind], label: labelText, message: CD_MESSAGES[kind], interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_CLOSING_DISCLOSURE_COMMAND' as const, style: 'SECONDARY' as const,
  });
  const hasDraft = Boolean(workspace?.revisions.some((revision) => revision.status === 'DRAFT'));
  const cdActions = !canChange ? [] : [
    ...(hasDraft ? [cdAction('DRAFT_EDIT', 'Edit the draft'), cdAction('CONFIRM', 'Confirm the draft figures')] : [cdAction('DRAFT_START', 'Start a revision')]),
    ...(workspace ? [cdAction('FUNDS_UPDATE', 'Update funds readiness')] : []),
  ];
  if (!workspace) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'BUYER_DISCLOSURE_NOT_RECORDED',
      blocks: [{ type: 'SUMMARY', id: 'buyer-disclosure-unrecorded', title: 'No Closing Disclosure has been recorded yet', body: 'Upload or manually enter the latest Closing Disclosure once your lender or closing professional sends it.', tone: 'CAUTION', actions: cdActions }],
      suggestions: [],
    };
  }
  const outstanding: string[] = [];
  if (!workspace.fundsReady) outstanding.push('funds readiness');
  if (!workspace.instructionsVerified) outstanding.push('wire-instruction verification');
  if (!workspace.questionsResolved) outstanding.push('open questions');
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-disclosure-summary',
    title: outstanding.length ? `${outstanding.length} item${outstanding.length === 1 ? '' : 's'} still open before funds are ready` : 'Funds and Closing Disclosure review are recorded as ready',
    body: outstanding.length ? `Still open: ${outstanding.join(', ')}.` : 'Funds method, wire-instruction verification, and questions are all recorded as resolved.',
    tone: outstanding.length ? 'CAUTION' : 'DEFAULT',
    actions: cdActions,
  }, {
    type: 'EVIDENCE', id: 'buyer-disclosure-evidence', title: 'Closing readiness freshness',
    items: [{ label: 'Closing Disclosure and funds workspace', source: 'Buyer Closing Disclosure', observedAt: workspace.updatedAt instanceof Date ? workspace.updatedAt.toISOString() : workspace.updatedAt }],
  }, {
    type: 'BOUNDARY', id: 'buyer-disclosure-wire-boundary', title: 'Wire-fraud protection', body: 'Never trust changed emailed wire instructions. Independently verify funds instructions using a known phone number. ContractToCozy never supplies or validates destination account details.', severity: 'CAUTION', suggestions: [],
  }];
  return {
    status: outstanding.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: outstanding.length ? 'BUYER_DISCLOSURE_FUNDS_NOT_READY' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

// IW-PRES-020 (FRD v1.91): the closing-day workspace's own five checks as a ring. The figure is the page's: how many of
// the workspace's recorded checks are done (the summary already says "X of 5 ready" when nothing blocks). The tiles are
// the checks done, not yet done, and the blockers recorded on the Buyer Plan; the next steps are up to three blockers
// first and then the checks still to do, each linking to the plan. Nothing is decided here: no actions are declared.
const BUYER_CLOSING_DAY_CHECKS = [
  ['identificationReady', 'Identification'], ['requiredDocumentsReady', 'Required documents'], ['fundsReadinessReviewed', 'Funds readiness reviewed'],
  ['blockersReviewed', 'Blockers reviewed'], ['questionsResolved', 'Questions resolved'],
] as const;

export function buyerClosingDayProgress(
  workspace: Partial<Record<typeof BUYER_CLOSING_DAY_CHECKS[number][0], boolean>> | null,
  blockers: ReadonlyArray<{ id: string; title: string; status: string }>,
): Extract<AskPresentationBlock, { type: 'PROGRESS' }> | null {
  if (!workspace) return null;
  const checks = BUYER_CLOSING_DAY_CHECKS.map(([key, label]) => ({ key, label, done: Boolean(workspace[key]) }));
  const done = checks.filter((check) => check.done).length;
  const pending = checks.filter((check) => !check.done);
  const steps = [
    ...blockers.map((blocker) => ({ id: blocker.id, title: blocker.title, description: 'Blocker recorded on the Buyer Plan', status: blocker.status })),
    ...pending.map((check) => ({ id: `closing-day-check-${check.key}`, title: check.label, description: 'Closing-day check not done yet', status: 'PENDING' })),
  ].slice(0, 3);
  return {
    type: 'PROGRESS', id: 'buyer-closing-day-progress', title: 'Closing-day readiness',
    description: 'Counts the five checks recorded on your closing-day workspace. Blockers on the Buyer Plan are listed but are not part of the count.',
    percent: Math.round((done / checks.length) * 100),
    basis: `${done} of ${checks.length} closing-day checks done`,
    metrics: [
      { label: 'Done', value: String(done), tone: 'DEFAULT' },
      { label: 'Not yet', value: String(pending.length), tone: pending.length ? 'CAUTION' : 'DEFAULT' },
      { label: 'Blockers', value: String(blockers.length), tone: blockers.length ? 'CAUTION' : 'DEFAULT' },
    ],
    nextSteps: steps.map((step) => ({ ...step, meta: [], href: null, entityType: null })),
    actions: [],
  };
}

async function buyerClosingDayReadinessResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s closing-day readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no closing-day checklist to review.');
  }
  const canRecordClose = data.overview.journey?.status !== 'PAUSED' && (await ensurePropertyAccess(userId, propertyId)).role !== HouseholdRole.VIEWER;
  const closingDayData = await BuyerClosingDayService.get(userId, propertyId);
  const view = closingDayData as unknown as ClosingDayView;
  const missing = professionalCloseGaps(view);
  const workspace = closingDayData.workspace as unknown as { identificationReady: boolean; requiredDocumentsReady: boolean; fundsReadinessReviewed: boolean; blockersReviewed: boolean; questionsResolved: boolean; professionalClosingConfirmedAt: string | null } | null;
  const blockers = (closingDayData as { blockers?: Array<{ id: string; title: string; status: string }> }).blockers ?? [];
  const checklist: Array<boolean> = workspace ? [workspace.identificationReady, workspace.requiredDocumentsReady, workspace.fundsReadinessReviewed, workspace.blockersReviewed, workspace.questionsResolved] : [];
  const readyCount = checklist.filter(Boolean).length;
  const professionalConfirmed = Boolean(workspace?.professionalClosingConfirmedAt);
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-closing-day-summary',
    title: professionalConfirmed ? 'The professional close is confirmed complete' : blockers.length ? `${blockers.length} blocker${blockers.length === 1 ? ' remains' : 's remain'} before closing day` : `${readyCount} of ${checklist.length || 5} closing-day items ready`,
    body: professionalConfirmed ? 'This purchase has moved to the first-90-day homeowner experience.' : missing.length ? `${missing.length} ${missing.length === 1 ? 'thing is' : 'things are'} still needed before the closing can be recorded. They’re listed below.` : 'Everything needed is in place. Record the closing once it has actually finished.',
    tone: blockers.length ? 'CAUTION' : 'DEFAULT',
    // Recording the professional close (FRD v1.461): a contributor or owner, once, and offered only when nothing is missing (1.705). The command checks it all again.
    actions: [...(!professionalConfirmed && !missing.length && canRecordClose ? [{
      id: PROFESSIONAL_CLOSE_ACTION_ID, label: 'Record that my closing is complete', interactionType: 'START_WORKFLOW' as const, message: PROFESSIONAL_CLOSE_MESSAGE,
      operationId: 'BUYER_CLOSING_ITEM_COMMAND' as const, entityType: PROFESSIONAL_CLOSE_ENTITY_TYPE, entityId: propertyId, style: 'PRIMARY' as const,
    }, closingFormAction('CLOSING_BEFORE'), closingFormAction('CLOSING_AT')] : []), ...(professionalConfirmed && canRecordClose ? [{
      id: SETUP_ACTION_IDS.SIGNED_PAPERS, label: closingDayData.signedDocument ? 'Replace my signed papers' : 'Attach my signed papers', interactionType: 'START_WORKFLOW' as const, message: SETUP_MESSAGES.SIGNED_PAPERS,
      operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style: 'SECONDARY' as const,
    }] : [])],
  }];
  // IW-PRES-020 (FRD v1.91): the workspace's five checks as a ring, ahead of the blockers list.
  const ring = buyerClosingDayProgress(workspace, blockers);
  if (ring) blocks.push(ring);
  if (!professionalConfirmed && missing.length) blocks.push(closingGapList(view, 'buyer-closing-day-remaining', 'Still needed', 'Fill these in as they happen.', canRecordClose));
  if (blockers.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-closing-day-blockers', title: 'Blockers before closing day', description: 'Open or blocking tasks recorded on the Buyer Plan.',
      sections: [{ id: 'blockers', title: 'Blockers', count: blockers.length, items: blockers.slice(0, 10).map((blocker) => ({
        id: blocker.id, title: blocker.title, description: null, meta: [], status: blocker.status, href: null,
      })) }], collection: boundedCollection(blockers, 10), actions: [],
    });
  }
  blocks.push({ type: 'BOUNDARY', id: 'buyer-closing-day-wire-boundary', title: 'Wire-fraud protection', body: 'Never trust changed emailed wire instructions. Independently verify funds instructions using a known phone number.', severity: 'CAUTION', suggestions: [] });
  return {
    status: !professionalConfirmed && (blockers.length || readyCount < 5) ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: blockers.length ? 'BUYER_CLOSING_DAY_HAS_BLOCKERS' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerContractTimelineResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s contract timeline right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no contract to review.');
  }
  const role = (await ensurePropertyAccess(userId, propertyId)).role;
  const canChange = role !== HouseholdRole.VIEWER;
  const isOwner = role === HouseholdRole.OWNER;
  const contractData = await BuyerContractService.get(userId, propertyId);
  const workspace = contractData.workspace as unknown as { revisions: Array<{ id: string; status: string; targetClosingDate: string | null; acceptedAt: string | null; contingencies: Array<{ id: string; label: string; status: string; dueAt: string | null }> }> } | null;
  const current = workspace?.revisions.find((revision) => revision.status === 'CONFIRMED') ?? null;
  // Contract revision controls (FRD v1.349): declared actions; the command re-checks everything and keeps per-field confirmation.
  type DraftView = { id: string; revisionNumber: number; targetClosingDate: string | null; acceptedAt: string | null; contingencies: Array<{ id: string; label: string; status: string; dueAt: string | null }> };
  const draft = (workspace?.revisions.find((revision) => revision.status === 'DRAFT') ?? null) as unknown as DraftView | null;
  const contractAction = (kind: ContractKind, labelText: string) => ({
    id: CONTRACT_ACTION_IDS[kind], label: labelText, message: CONTRACT_MESSAGES[kind], interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_CONTRACT_COMMAND' as const, style: 'SECONDARY' as const,
  });
  const contingencyAction = () => ({
    id: CONTRACT_ACTION_IDS.CONTINGENCY_UPDATE, label: 'Update this contingency', message: CONTRACT_MESSAGES.CONTINGENCY_UPDATE, interactionType: 'MUTATE_RECORD' as const,
    operationId: 'BUYER_CONTRACT_COMMAND' as const, style: 'SECONDARY' as const,
  });
  const contractActions = !canChange ? [] : draft
    ? [contractAction('DRAFT_EDIT', 'Edit the draft'), contractAction('CONTINGENCY_ADD', 'Add a contingency'), contractAction('CONFIRM', 'Confirm the draft')]
    : [contractAction('DRAFT_START', 'Start a revision')];
  // Contingency labels and types are contract terms (owner-only). Non-owners get status, counts and deadlines, so no label is placed in any block for them.
  const draftBlock = draft && isOwner ? [{
    type: 'GROUPED_LIST' as const, filters: [], id: 'buyer-contract-draft', title: `Draft revision ${draft.revisionNumber}`, description: 'Not part of your plan until you confirm it against the signed contract.',
    sections: [{ id: 'draft', title: 'Contingencies in the draft', count: draft.contingencies.length, items: draft.contingencies.slice(0, 15).map((item) => ({
      id: item.id, title: item.label, description: null, meta: [item.dueAt ? `Due ${humanDate(new Date(item.dueAt))}` : null].filter((value): value is string => Boolean(value)),
      status: item.status, href: null, entityType: CONTRACT_ENTITY_TYPE, actions: canChange ? [contingencyAction()] : [],
    })) }], collection: boundedCollection(draft.contingencies, 15), actions: [],
  }] : [];
  if (!current) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'BUYER_CONTRACT_NOT_CONFIRMED',
      blocks: [{ type: 'SUMMARY', id: 'buyer-contract-unconfirmed', title: 'No confirmed contract revision is recorded yet', body: 'Upload or record the accepted contract and confirm its extracted dates and terms.', tone: 'CAUTION', actions: contractActions }, ...draftBlock],
      suggestions: [],
    };
  }
  const openContingencies = current.contingencies.filter((item) => item.status === 'ACTIVE');
  const conflicts = contractData.conflicts ?? [];
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-contract-summary',
    title: conflicts.length ? 'The confirmed contract conflicts with another recorded date' : (openContingencies.length ? `${openContingencies.length} contract contingenc${openContingencies.length === 1 ? 'y is' : 'ies are'} still open` : 'No contract contingency is currently open'),
    body: `${conflicts.join(' ') || `Accepted ${current.acceptedAt ? humanDate(new Date(current.acceptedAt)) : 'date not recorded'}, target closing ${current.targetClosingDate ? humanDate(new Date(current.targetClosingDate)) : 'not recorded'}.`}${!isOwner && openContingencies.length ? ` ${openContingencies.length} active contingenc${openContingencies.length === 1 ? 'y has' : 'ies have'} ${nextDueDate(openContingencies.map((item) => item.dueAt)) ? `a deadline; the next is ${humanDate(nextDueDate(openContingencies.map((item) => item.dueAt))!)}` : 'no deadline recorded'}. ${OWNER_DETAIL_NOTE}` : ''}`,
    tone: conflicts.length || openContingencies.length ? 'CAUTION' : 'DEFAULT',
    actions: contractActions,
  }, ...draftBlock];
  if (isOwner && openContingencies.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-contract-contingencies', title: 'Open contingencies', description: 'From the confirmed contract revision.',
      sections: [{ id: 'contingencies', title: 'Contingencies', count: openContingencies.length, items: openContingencies.slice(0, 10).map((item) => ({
        id: item.id, title: item.label, description: null,
        meta: [item.dueAt ? `Due ${humanDate(new Date(item.dueAt))}` : null].filter((value): value is string => Boolean(value)),
        status: item.status, href: null,
      })) }], collection: boundedCollection(openContingencies, 10), actions: [],
    });
  }
  blocks.push(BUYER_PROFESSIONAL_BOUNDARY);
  return {
    status: conflicts.length || openContingencies.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: conflicts.length ? 'BUYER_CONTRACT_HAS_CONFLICTS' : openContingencies.length ? 'BUYER_CONTRACT_HAS_OPEN_CONTINGENCIES' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerNegotiationReadinessResult(userId: string, propertyId: string, canChange = false, isOwner = false): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s negotiation readiness right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || !data.overview) {
    return buyerNotActiveResult(propertyId, data.contextVersion, 'This purchase property does not have an active Buyer Plan yet, so there is no negotiation to review.');
  }
  const findings = await prisma.inspectionFinding.findMany({
    where: { propertyId, buyerDisposition: 'PRE_CLOSE_NEGOTIATION' },
    select: {
      id: true, reportId: true, homeSystem: true, severity: true,
      // The inspector's free-form description is owner-only and is not even selected for anyone else.
      ...(isOwner ? { inspectorDescription: true } : {}),
      negotiationCaseLinks: { select: { id: true, sellerResponse: true, outcome: true } },
    },
    orderBy: { severity: 'desc' },
  });
  const pendingResponse = findings.filter((finding) => !finding.negotiationCaseLinks.length || finding.negotiationCaseLinks.every((link) => link.sellerResponse === 'PENDING'));
  const resolved = findings.filter((finding) => finding.negotiationCaseLinks.some((link) => link.outcome !== 'PENDING'));
  const inDiscussion = findings.filter((finding) => !pendingResponse.includes(finding) && !resolved.includes(finding));
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-negotiation-summary',
    title: findings.length ? `${pendingResponse.length} of ${findings.length} negotiation item${findings.length === 1 ? '' : 's'} still await a seller response` : 'No finding is currently in negotiation',
    body: findings.length ? `${resolved.length} resolved, ${inDiscussion.length} in discussion, ${pendingResponse.length} awaiting response.` : 'Classify a material inspection finding as seller negotiation to start tracking it here.',
    tone: pendingResponse.length ? 'CAUTION' : 'DEFAULT',
    actions: findings.length ? [] : [
      { id: 'buyer-negotiation-review-findings', label: 'Review inspection findings', message: 'Which inspection findings still need a decision?', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_INSPECTION_REVIEW' as const, style: 'PRIMARY' as const },
      { id: 'buyer-inspection-add-report', label: 'Add inspection report', message: 'Show my closing documents', interactionType: 'START_WORKFLOW' as const, operationId: 'BUYER_DOCUMENT_READINESS' as const, style: 'SECONDARY' as const },
    ],
  }];
  if (findings.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'buyer-negotiation-findings', title: 'Findings in negotiation', description: 'From confirmed inspection findings classified for seller negotiation.',
      sections: [{ id: 'findings', title: 'Findings', count: findings.length, items: findings.slice(0, 10).map((finding) => ({
        id: finding.id, title: finding.homeSystem, description: isOwner ? ((finding as { inspectorDescription?: string | null }).inspectorDescription?.slice(0, 140) ?? null) : null,
        meta: [finding.severity], status: finding.negotiationCaseLinks[0]?.sellerResponse ?? 'PENDING', href: null,
        // A contributor or owner can start negotiating a finding, then record what the seller said and the result.
        entityType: BUYER_FINDING_ENTITY_TYPE, parentId: finding.reportId,
        actions: canChange ? [finding.negotiationCaseLinks.length
          ? { id: BUYER_NEGOTIATION_ACTION_IDS.OUTCOME, label: 'Record the seller response', message: BUYER_NEGOTIATION_MESSAGES.OUTCOME, operationId: 'NEGOTIATION_SHIELD_BUYER_COMMAND', interactionType: 'MUTATE_RECORD' as const, style: 'PRIMARY' as const }
          : { id: BUYER_NEGOTIATION_ACTION_IDS.START, label: 'Start negotiating', message: BUYER_NEGOTIATION_MESSAGES.START, operationId: 'NEGOTIATION_SHIELD_BUYER_COMMAND', interactionType: 'MUTATE_RECORD' as const, style: 'PRIMARY' as const }] : [],
      })) }], collection: boundedCollection(findings, 10), actions: [],
    });
  }
  blocks.push(BUYER_PROFESSIONAL_BOUNDARY);
  return {
    status: pendingResponse.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: pendingResponse.length ? 'BUYER_NEGOTIATION_AWAITING_RESPONSE' : undefined,
    contextVersion: data.contextVersion,
    blocks,
    suggestions: [],
  };
}

async function buyerCostReadinessResult(userId: string, propertyId: string, message = ''): Promise<AskOperationResult> {
  const context = await loadBuyerPlanContext(userId, propertyId);
  if (context.status !== 'AVAILABLE' || !context.data) return buyerNotActiveResult(propertyId, null, 'Ask could not load this purchase’s near-term costs right now.');
  const { data } = context;
  if (data.presentationMode === 'CANDIDATE' || (!data.overview && !data.ownership)) {
    return buyerNotActiveResult(propertyId, data.contextVersion, noPlanBody(data.presentationMode, 'This purchase property does not have an active Buyer Plan yet, so there are no recorded near-term costs.'));
  }
  const costOwner = (await ensurePropertyAccess(userId, propertyId)).role === HouseholdRole.OWNER;
  const tasks = await HomeBuyerTaskService.getTasks(userId, propertyId);
  const openApplicable = tasks.filter((task) => task.applicability !== 'NOT_APPLICABLE' && !['COMPLETED', 'NOT_NEEDED', 'CANCELLED'].includes(task.status));
  const close = data.ownership?.ownershipStartedAt ?? data.overview?.journey?.targetCloseDate;
  const horizon = (close ? Date.parse(close) : Date.now()) + 90 * 86400000;
  const bucket = (task: typeof tasks[number]) => {
    if (task.phase === 'RECURRING_HOME' || (task.dueAt && task.dueAt.getTime() > horizon)) return 'Later';
    if (task.taskType === 'MOVE' || task.phase === 'MOVE_IN') return 'Moving';
    if (task.phase === 'FIRST_30_DAYS' || task.phase === 'DAYS_31_TO_90') return 'After closing — first 90 days';
    if (task.checklistSection === 'CLOSING_DAY') return 'Closing day';
    if (task.phase && !task.dueAt) return 'Unscheduled';
    return 'Before closing';
  };
  const estimated = openApplicable.filter(task => task.hasEstimate || task.estimatedCostCents != null);
  const costedTasks = estimated.filter(task => !['Later', 'Unscheduled'].includes(bucket(task)));
  const missing = openApplicable.length - estimated.length;
  const totalCents = costedTasks.reduce((sum, task) => sum + (task.estimatedCostCents ?? 0), 0);
  const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY', id: 'buyer-cost-summary',
    // Owner policy 2026-11-12: individual and total amounts are owner-only. A non-owner gets counts and which tasks still lack an estimate; no amount is computed into any non-owner block.
    title: !costedTasks.length ? 'No near-term cost estimates are recorded yet' : costOwner ? `${money(totalCents)} in recorded near-term costs across ${costedTasks.length} item${costedTasks.length === 1 ? '' : 's'}` : `${costedTasks.length} open task${costedTasks.length === 1 ? ' has' : 's have'} a recorded cost estimate`,
    body: `${costOwner ? 'Estimates through 90 days after actual or target closing (next 90 days if unset).' : OWNER_AMOUNTS_NOTE} ${missing} open task${missing === 1 ? ' has' : 's have'} no estimate yet. ${estimated.length - costedTasks.length} later or unscheduled estimates excluded.`,
    tone: 'DEFAULT',
    actions: [],
  }];
  if (costOwner && openApplicable.length) {
    const groups = ['Before closing', 'Closing day', 'Moving', 'After closing — first 90 days', 'Later', 'Unscheduled'];
    const ordered = groups.flatMap(name => openApplicable.filter(task => bucket(task) === name));
    const page = buyerPage(message, ordered.length);
    blocks.push({
      type: 'GROUPED_LIST', filters: page.filters, id: 'buyer-cost-items', title: 'Recorded cost items', description: page.caption + ' · Future post-closing tasks are grouped separately for budgeting.',
      sections: groups.flatMap((name, index) => {
        const rows = page.rows(ordered).filter(task => bucket(task) === name);
        return rows.length ? [{ id: 'costs-' + index, title: name, count: rows.length, items: rows.map(task => ({
          id: task.id, title: task.title, description: null, meta: [task.estimatedCostCents == null ? 'No estimate' : money(task.estimatedCostCents)], status: task.status, href: null,
          entityType: 'BUYER_TASK' as const,
          actions: task.planStatus === 'ACTIVE' ? [{
            id: 'buyer-task-update', label: task.estimatedCostCents == null ? 'Add estimate' : 'Update estimate',
            message: 'Update this Buyer Plan task.', interactionType: 'MUTATE_RECORD' as const, operationId: 'BUYER_TASK_UPDATE' as const, style: 'PRIMARY' as const,
          }] : [],
        })) }] : [];
      }), actions: [],
    });
  }
  blocks.push({ type: 'BOUNDARY', id: 'buyer-cost-boundary', title: 'Modelled estimate, not a quote', body: 'These figures are recorded or modelled estimates. Confirm actual costs with your provider, lender, or closing professional before relying on them financially.', severity: 'INFO', suggestions: [] });
  return {
    status: 'ANSWERED',
    contextVersion: data.contextVersion,
    blocks,
    // B10 fix: previously an unconditional pair even with zero costed
    // tasks -- the response itself already covers "what to do next" via
    // the SUMMARY block's own "Add an estimated cost..." CTA in that case,
    // so a chat-level suggestion has nothing genuinely relevant to add.
    suggestions: [],
  };
}

function buyerFindingDispositionFromMessage(message: string): 'VERIFIED_FACT' | 'PRE_CLOSE_NEGOTIATION' | 'POST_CLOSE_ACTION' | 'DISMISSED' | null {
  if (/\bdismiss/i.test(message)) return 'DISMISSED';
  if (/\bverified fact\b|\bverify\b|\bconfirm(?:ed)? fact\b/i.test(message)) return 'VERIFIED_FACT';
  if (/\bpost[- ]close\b/i.test(message)) return 'POST_CLOSE_ACTION';
  if (/\bnegotiat/i.test(message)) return 'PRE_CLOSE_NEGOTIATION';
  return null;
}

async function buyerFindingDispositionResult(userId: string, propertyId: string, message: string, selectedId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'buyer-finding-disposition-permission', title: 'A contributor or owner needs to classify this finding', body: 'Classifying a finding changes the shared inspection and closing record. Viewers can review but cannot change it.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const findings = await prisma.inspectionFinding.findMany({
    where: { propertyId, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' } },
    orderBy: { id: 'asc' },
    select: { id: true, reportId: true, homeSystem: true, subsystem: true, location: access.role === HouseholdRole.OWNER, severity: true, buyerDisposition: true, buyerDispositionAt: true, ...(access.role === HouseholdRole.OWNER ? { inspectorDescription: true } : {}) },
  });
  if (!findings.length) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'NO_OPEN_FINDINGS',
      blocks: [{
        type: 'SUMMARY', id: 'buyer-finding-disposition-empty', title: 'No open inspection finding is available to classify',
        body: 'Confirm an inspection report first, or you’ve already reviewed all available findings.', tone: 'DEFAULT',
        actions: [{
          id: 'buyer-inspection-add-report', label: 'Add inspection report', message: 'Show my closing documents',
          interactionType: 'START_WORKFLOW', operationId: 'BUYER_DOCUMENT_READINESS', style: 'PRIMARY',
        }],
      }],
      suggestions: [],
    };
  }
  const disposition = buyerFindingDispositionFromMessage(message);
  const choices = findings.map(finding => ({ ...finding, title: [finding.homeSystem, finding.subsystem].filter(Boolean).join(' ') }));
  const tokens = new Set(message.toLowerCase().split(/[^a-z0-9]+/));
  const systems = INSPECTION_HOME_SYSTEMS.filter(system => system.toLowerCase().split('_').some(word => tokens.has(word)));
  const hits = choices.filter(choice => (!systems.length || (systems.length === 1 && systems[0] === choice.homeSystem.toUpperCase())) && [choice.homeSystem, choice.subsystem].some(part => {
    const words = part?.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2);
    return words?.length && words.every(word => tokens.has(word));
  }));
  const matched = selectedId ? choices.find(choice => choice.id === selectedId)
    : hits.length === 1 ? hits[0] : null;
  if (!matched || !disposition) {
    const page = buyerPage(message, findings.length);
    return {
      status: 'NEEDS_ENTITY', reasonCode: !matched ? 'BUYER_FINDING_SELECTION_REQUIRED' : 'BUYER_FINDING_DISPOSITION_REQUIRED',
      blocks: [{
        type: 'GROUPED_LIST', filters: page.filters, id: 'buyer-finding-disposition-select', title: matched ? `How should ${matched.title} be classified?` : 'Choose the finding to classify',
        description: matched ? 'Say negotiation, post-close, verified fact, or dismissed.' : 'Name the finding and the decision: negotiation, post-close, verified fact, or dismissed.',
        sections: [{ id: 'findings', title: 'Open findings', count: findings.length, items: page.rows(findings).map((finding) => ({
          id: finding.id, title: [finding.homeSystem, finding.subsystem].filter(Boolean).join(' '), description: access.role === HouseholdRole.OWNER ? ((finding as { inspectorDescription?: string | null }).inspectorDescription?.slice(0, 140) ?? null) : null,
          meta: [finding.severity, ...(finding.location && access.role === HouseholdRole.OWNER ? [finding.location] : [])], status: finding.buyerDisposition, href: null, entityType: BUYER_FINDING_ENTITY_TYPE, parentId: finding.reportId,
          actions: ['Negotiation', 'Post-close', 'Verified fact', 'Dismiss'].map((label, index) => ({
            id: 'buyer-classify-' + index, label: disposition && buyerFindingDispositionFromMessage(label) === disposition ? 'Review ' + label : label, message: 'Classify this inspection finding for ' + label,
            operationId: 'BUYER_FINDING_DISPOSITION' as const, interactionType: 'MUTATE_RECORD' as const, style: 'SECONDARY' as const,
          })),
        })) }], actions: [],
      }],
      suggestions: [],
    };
  }
  const confirmationVersion = 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const dispositionLabel = { VERIFIED_FACT: 'verified fact', PRE_CLOSE_NEGOTIATION: 'seller negotiation', POST_CLOSE_ACTION: 'post-close work', DISMISSED: 'dismissed' }[disposition];
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_FINDING_DISPOSITION_CONFIRMATION_REQUIRED',
    parameters: {
      buyerFindingId: matched.id, buyerFindingDisposition: disposition,
      buyerFindingVersion: matched.buyerDispositionAt ? matched.buyerDispositionAt.toISOString() : null,
      confirmationVersion, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'buyer-finding-disposition-review', title: `Classify as ${dispositionLabel}?`, body: 'No finding, task, or journey has changed yet.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `buyer-finding-disposition-${matched.id}-${confirmationVersion}`, version: confirmationVersion,
      title: `Classify this finding as ${dispositionLabel}?`,
      description: 'This updates the finding disposition and its linked Buyer Plan task.',
      fields: [
        { label: 'Finding', value: matched.title },
        { label: 'New disposition', value: dispositionLabel },
      ],
      editableFields: [], confirmLabel: 'Classify finding', consentText: 'I confirm this classification and authorize updating the shared inspection and closing record.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function buyerLifecycleUpdateResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (/\bwe closed today\b|\bclosed (?:today|yesterday)\b/i.test(message)) {
    return buyerClosingDayReadinessResult(userId, propertyId);
  }
  if (/\b(?:pause|resume)\b/i.test(message)) {
    const isResume = /\bresume\b/i.test(message);
    if (access.role !== HouseholdRole.OWNER) {
      return {
        status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
        blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-pause-permission', title: `Only the property owner can ${isResume ? 'resume' : 'pause'} this purchase`, body: `${isResume ? 'Resuming' : 'Pausing'} this purchase requires owner permission.`, tone: 'CAUTION', actions: [] }],
        suggestions: [],
      };
    }
    const confirmationVersion = 1;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    return {
      status: 'NEEDS_CONFIRMATION', reasonCode: isResume ? 'BUYER_RESUME_CONFIRMATION_REQUIRED' : 'BUYER_PAUSE_CONFIRMATION_REQUIRED',
      parameters: { buyerLifecycleAction: isResume ? 'RESUME' : 'PAUSE', confirmationVersion, confirmationExpiresAt: expiresAt.toISOString() },
      blocks: [{
        type: 'SUMMARY', id: 'buyer-lifecycle-pause-review', title: `Review this ${isResume ? 'resume' : 'pause'}`,
        body: isResume ? 'Nothing has changed yet. Resuming reactivates deadline reminders and active tasks.' : 'Nothing has changed yet. Pausing stops deadline reminders while preserving all recorded work.',
        tone: 'DEFAULT', actions: [],
      }],
      confirmation: {
        confirmationId: `buyer-lifecycle-${isResume ? 'resume' : 'pause'}-${propertyId}-${confirmationVersion}`, version: confirmationVersion,
        title: isResume ? 'Resume this purchase?' : 'Pause this purchase?',
        description: isResume ? 'This reactivates deadline reminders for this purchase.' : 'This stops deadline reminders for this purchase without cancelling it. Recorded work, documents, findings, and evidence are preserved.',
        fields: [], editableFields: [], confirmLabel: isResume ? 'Resume purchase' : 'Pause purchase',
        consentText: `I confirm this purchase is being ${isResume ? 'resumed' : 'paused'}.`, expiresAt: expiresAt.toISOString(),
      },
      suggestions: [],
    };
  }
  if (/\bcancel\b/i.test(message)) {
    if (access.role !== HouseholdRole.OWNER) {
      return {
        status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
        blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-cancel-permission', title: 'Only the property owner can cancel this purchase', body: 'Cancelling this purchase requires owner permission.', tone: 'CAUTION', actions: [] }],
        suggestions: [],
      };
    }
    const reasonMatch = message.match(/\bcancel\b.{0,10}\b(?:this|my)\b.{0,20}\b(?:purchase|buyer plan|closing)\b\s*[:\-]?\s*(.*)$/i);
    const reason = (reasonMatch?.[1] ?? '').trim();
    if (reason.length < 5) {
      return {
        status: 'NEEDS_CLARIFICATION', reasonCode: 'BUYER_CANCEL_REASON_REQUIRED',
        ...durableFreeTextClarification('BUYER_LIFECYCLE_UPDATE', 'Why is this purchase being cancelled? A short reason is required.'),
        blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-cancel-reason', title: 'Why is this purchase being cancelled?', body: 'A short reason (at least 5 characters) is required and is preserved with the cancelled journey.', tone: 'CAUTION', actions: [] }],
        suggestions: [],
      };
    }
    const confirmationVersion = 1;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    return {
      status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_CANCEL_CONFIRMATION_REQUIRED',
      parameters: { buyerLifecycleAction: 'CANCEL', buyerCancelReason: reason, confirmationVersion, confirmationExpiresAt: expiresAt.toISOString() },
      blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-cancel-review', title: 'Review this cancellation', body: 'Nothing has changed yet. Cancelling stops reminders and preserves completed work, documents, findings, and evidence.', tone: 'CAUTION', actions: [] }],
      confirmation: {
        confirmationId: `buyer-lifecycle-cancel-${propertyId}-${confirmationVersion}`, version: confirmationVersion,
        title: 'Cancel this purchase?', description: 'This stops deadline reminders, cancels open tasks and milestones, and preserves completed work, documents, findings, and evidence.',
        fields: [{ label: 'Reason', value: reason }],
        editableFields: [], confirmLabel: 'Cancel purchase', consentText: 'I confirm this purchase is being cancelled and authorize stopping its active reminders and tasks.', expiresAt: expiresAt.toISOString(),
      },
      suggestions: [],
    };
  }
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } });
  const newDate = extractMaintenanceDueDate(message, new Date(), safeTimezone(property?.timezone));
  const isMoveIn = /\bmove[- ]in\b/i.test(message);
  if (!newDate) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'BUYER_LIFECYCLE_DATE_REQUIRED',
      ...durableFreeTextClarification('BUYER_LIFECYCLE_UPDATE', 'What is the new date? Include a date such as YYYY-MM-DD.'),
      blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-date-required', title: 'What is the new date?', body: 'Include a date such as YYYY-MM-DD.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const confirmationVersion = 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'BUYER_LIFECYCLE_DATE_CONFIRMATION_REQUIRED',
    parameters: { buyerLifecycleAction: isMoveIn ? 'RESCHEDULE_MOVE_IN' : 'RESCHEDULE_CLOSING', buyerLifecycleDate: newDate, confirmationVersion, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'buyer-lifecycle-date-review', title: `Review this ${isMoveIn ? 'move-in' : 'target closing'} date change`, body: 'No date has changed yet. Unedited task due dates will recalculate from the new date.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `buyer-lifecycle-date-${propertyId}-${confirmationVersion}`, version: confirmationVersion,
      title: `Update the ${isMoveIn ? 'move-in' : 'target closing'} date to ${newDate}?`,
      description: 'This updates the recorded date and recalculates unedited task due dates from it.',
      fields: [{ label: isMoveIn ? 'New move-in date' : 'New target closing date', value: newDate }],
      editableFields: [], confirmLabel: 'Update date', consentText: 'I confirm this date change and authorize updating the shared Buyer Plan.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

registerCapabilityHandler('buyer.plan.status', async (envelope) => buyerPlanStatusResult(envelope.userId, envelope.propertyId!,
  envelope.launchContext?.entityType === 'BUYER_TASK' ? envelope.launchContext.entityId : null, envelope.message));

registerCapabilityHandler('buyer.deadlines', async (envelope) => {
  // B02 fix: a declared filter chip names the exact execution it was
  // rendered on (round 9's own convention, reused here) -- look up its
  // stored view state so the resultId/revision/selectedTaskId carry
  // forward across a lane-filter refinement, same mechanism Maintenance's
  // own filter chips already use.
  const priorViewState = envelope.launchContext?.sourceExecutionId
    ? await loadAskViewState(envelope.launchContext.sourceExecutionId, envelope.userId)
    : null;
  return buyerDeadlinesResult(envelope.userId, envelope.propertyId!, envelope.message, priorViewState);
});

registerCapabilityHandler('buyer.document-readiness', async (envelope) => buyerDocumentReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.inspection-review', async (envelope) => buyerInspectionReviewResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.task.complete', async (envelope) => buyerTaskCompleteResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext?.sourceExecutionId ?? null,
  envelope.launchContext?.entityType === 'BUYER_TASK' ? envelope.launchContext.entityId ?? null : null));

registerCapabilityHandler('buyer.task.create', async (envelope) => buyerTaskCreateResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('buyer.task.update', async (envelope) => buyerTaskUpdateResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext?.sourceExecutionId ?? null,
  envelope.launchContext?.entityType === 'BUYER_TASK' ? envelope.launchContext.entityId ?? null : null));

registerCapabilityHandler('buyer.move-status', async (envelope) => buyerMoveStatusResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('buyer.financing-readiness', async (envelope) => buyerFinancingReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.title-escrow-readiness', async (envelope) => buyerTitleEscrowReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.walkthrough-readiness', async (envelope) => buyerWalkthroughReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.disclosure-funds-readiness', async (envelope) => buyerDisclosureFundsReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.closing-day-readiness', async (envelope) => buyerClosingDayReadinessResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.contract-timeline', async (envelope) => buyerContractTimelineResult(envelope.userId, envelope.propertyId!));

registerCapabilityHandler('buyer.negotiation-readiness', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return buyerNegotiationReadinessResult(envelope.userId, envelope.propertyId!, access.role !== 'VIEWER', access.role === 'OWNER');
});

registerCapabilityHandler('buyer.cost-readiness', async (envelope) => buyerCostReadinessResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('buyer.finding.disposition', async (envelope) => buyerFindingDispositionResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext?.entityType === BUYER_FINDING_ENTITY_TYPE ? envelope.launchContext.entityId : null));

registerCapabilityHandler('buyer.lifecycle.update', async (envelope) => buyerLifecycleUpdateResult(envelope.userId, envelope.propertyId!, envelope.message));
