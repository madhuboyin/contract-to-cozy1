import type { AskOperationResult } from './askOperationRegistry';
import type { AskOperationId } from './askOperationRegistry';
import type { RankedHomeAction } from '../homeActions.service';
import type { AskCaptureRequest } from '../../productFramework/ask/ask.contract';
import { resolveHealthFactorChecklist, urgencyLabel, type HealthFactorChecklistProperty } from './healthFactorChecklist';
import { buildPolicyConflictSection } from './policyConflictPresentation';
import type { ConflictedInsurancePolicyTerm } from '../coverageConflict.service';
import { isAppliancesInsight } from './healthGapCapture';
import { ACTIVATION_CONTEXT_SIGNAL } from '../activationContextGaps';
import { COMPLETION_EVIDENCE_POLICY } from '../intelligence/completionEvidencePolicy.registry';
import { WORK_ITEM_ENTITY_TYPE, WORK_ITEM_MESSAGES, workItemChangeable } from './support/homeWorkItemCommand';
import { legalUserWorkItemTransitions } from '../../modules/homeOperations/domain/userGovernance';

// Must equal INVENTORY_ADD_MESSAGE in handlers/inventory.handler.ts (pinned by test): the handler recognises the
// declared add action by this exact text, and importing it here would pull that handler's registrations into this pure module.
export const INVENTORY_ADD_ACTION_MESSAGE = 'Add an item to my home inventory.';

export type HomeActionPriority = 'NOW' | 'SOON' | 'PLAN' | 'CONSIDER';
type FocusedAskRouting = { operationId: AskOperationId; message: string; entityType?: string; entityId?: string; label?: string; keepLinkAsSecondary?: boolean };

/** Keeps Ask landing section prompts aligned with the dashboard's canonical partitions. */
export function homeActionPriorityFilter(message: string): HomeActionPriority[] | null {
  if (/\bneeds? attention now or soon\b/i.test(message)) return ['NOW', 'SOON'];
  if (/\bplan ahead\b/i.test(message)) return ['PLAN', 'CONSIDER'];
  if (/\b(?:urgent|right now|immediately|priority now)\b/i.test(message)) return ['NOW'];
  if (/\bsoon\b/i.test(message)) return ['SOON'];
  if (/\b(?:should i plan|planning|plan for|later)\b/i.test(message)) return ['PLAN'];
  if (/\bto consider\b/i.test(message)) return ['CONSIDER'];
  if (/\b(?:can wait|consider)\b/i.test(message)) return ['PLAN', 'CONSIDER'];
  return null;
}

export function focusedOperationForLaunchContext(context?: {
  entityType?: string | null;
  entityId?: string | null;
  actionId?: string | null;
}): AskOperationId | null {
  if (context?.entityType === 'HOME_ACTION' && (context.actionId || context.entityId)) return 'HOME_ACTIONS';
  if (context?.entityType === 'DECISION_THREAD' && context.entityId) return 'HVAC_DECISION_CONTINUE';
  if (context?.entityType === 'GUIDANCE_JOURNEY' && context.entityId) return 'GUIDANCE_JOURNEY_CONTINUE';
  if (context?.entityType === 'INVENTORY_ITEM' && context.entityId) return 'REPLACEMENT_GUIDANCE';
  return null;
}

function sentence(value: string): string {
  const trimmed = value.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

// Home Action focused-guidance CTA fix, Group A (gap audit §17; FRD v1.156).
// `action.primaryCta.href` is taken verbatim from the governed Home Action
// feed (shared with the traditional dashboard), so a focused-guidance turn's
// only action used to navigate the whole browser out of Ask. These eight
// destinations already have a certified Ask operation that reads the same
// data the traditional page would show -- routing to it in-Ask (via the same
// START_WORKFLOW pattern warranties.handler.ts/homeEventRadar.handler.ts
// already use for their own declared actions) keeps the homeowner in the
// conversation instead. Matched on `primaryCta.href` (the only signal this
// module receives) against the exact destinations the audit traced per-site
// in homeActionSourcePromotion.service.ts -- not a guess from the label,
// which is homeowner-facing copy, not a stable routing key. Groups B/C/D
// (drawer candidates, whole stateful tools, and guided journeys) are
// deliberately untouched here and keep navigating.
function parseHomeActionHref(href: string): { pathname: string; params: URLSearchParams } | null {
  try {
    const url = new URL(href, 'https://internal.invalid');
    return { pathname: url.pathname, params: url.searchParams };
  } catch {
    return null;
  }
}

function propertyToolPath(tool: string): RegExp {
  return new RegExp(`^/dashboard/properties/[^/]+/tools/${tool}$`);
}

function resolveGroupAAskRouting(href: string | undefined): FocusedAskRouting | null {
  if (!href) return null;
  const parsed = parseHomeActionHref(href);
  if (!parsed) return null;
  const { pathname, params } = parsed;

  if (pathname === '/dashboard/warranties') {
    return { operationId: 'WARRANTY_LOOKUP', message: 'Show my warranties' };
  }
  // Coverage-renewal's Warranty case (loadCoverageRenewalActions) links to the inventory
  // coverage tab, not /dashboard/warranties, but is the same underlying warranty record.
  if (/^\/dashboard\/properties\/[^/]+\/inventory$/.test(pathname) && params.get('tab') === 'coverage') {
    return { operationId: 'WARRANTY_LOOKUP', message: 'Show my warranties' };
  }
  // A withheld material action falls back to the exact inventory record so the
  // homeowner can review missing facts before proceeding. The inventory read
  // already has an inline canonical-detail surface; do not reopen the desktop
  // inventory drawer for that review.
  if (/^\/dashboard\/properties\/[^/]+\/inventory$/.test(pathname) && params.get('openItemId')) {
    return {
      operationId: 'INVENTORY_LOOKUP',
      message: 'Show this inventory item in my Home Record.',
      entityType: 'INVENTORY_ITEM',
      entityId: params.get('openItemId')!,
    };
  }
  if (propertyToolPath('coverage-intelligence').test(pathname) && params.get('stage') === 'questions') {
    return { operationId: 'COVERAGE_GAPS', message: 'What coverage gaps do I have?' };
  }
  const itemCoverage = pathname.match(/^\/dashboard\/properties\/[^/]+\/inventory\/items\/([^/]+)\/coverage$/);
  if (itemCoverage) {
    return {
      operationId: 'COVERAGE_GAPS',
      message: 'Review coverage options for this item.',
      entityType: 'INVENTORY_ITEM',
      entityId: decodeURIComponent(itemCoverage[1]),
    };
  }
  if (pathname === '/dashboard/home-event-radar') {
    return { operationId: 'HOME_EVENT_RADAR_FEED', message: 'Show my Home Event Radar feed' };
  }
  if (propertyToolPath('sell-hold-rent').test(pathname)) {
    return { operationId: 'SELL_HOLD_RENT_ANALYSIS', message: 'Should I sell, hold, or rent this property?' };
  }
  // A focused sale-readiness Home Action already names the exact item in the
  // answer above. Continue with the canonical checklist in Ask instead of
  // sending the primary review CTA back to the Sale Case desktop tool.
  if (propertyToolPath('sale-case').test(pathname)) {
    return { operationId: 'SELLER_PREP_CHECKLIST', message: 'Check my sale readiness' };
  }
  if (propertyToolPath('mortgage-refinance-radar').test(pathname)) {
    return { operationId: 'REFINANCE_ANALYSIS', message: 'Should I refinance my mortgage?' };
  }
  // Excludes the in-progress ?section=in-progress&actionId=... resume case (Group C):
  // that is a specific, already-started benefit action, not the general opportunities list.
  if (propertyToolPath('savings-benefits').test(pathname) && !params.has('actionId')) {
    return { operationId: 'SAVINGS_OPPORTUNITIES', message: 'What savings opportunities are available for this home?' };
  }
  // Sweep of the remaining producers (gap audit §17; FRD v1.170): the incident producer's fallback
  // destination when there is neither a weather-preparation page nor a proposed-action URL. Same
  // precedent as inspection-hub/:reportId above -- an entity-detail href routes to the operation that
  // reads that record set. INCIDENT_CLAIM_STATUS is property-wide (scoped by the word "incidents"; the phrasing is one the deterministic router recognises without the forced hint), so
  // the focused incident is in the list, not singled out. The bare /incidents list is not matched: it
  // only ever appears as a secondary escalation link, and only the primary CTA is routed here.
  if (/^\/dashboard\/properties\/[^/]+\/incidents\/[^/]+$/.test(pathname)) {
    return { operationId: 'INCIDENT_CLAIM_STATUS', message: 'What incidents are recorded for this home?' };
  }
  // A project with no renovation case (that is Group C, matched above by its /renovations/ path). The
  // phrase names the tracker explicitly: the tracked-projects router excludes create/start/permit wording.
  if (/^\/dashboard\/properties\/[^/]+\/projects\/[^/]+$/.test(pathname)) {
    return { operationId: 'PROJECT_TRACKER_PROJECTS', message: 'Show my projects in the project tracker' };
  }
  if (propertyToolPath('property-tax').test(pathname) && params.get('stage') === 'appeal') {
    return { operationId: 'PROPERTY_TAX_APPEAL_READINESS', message: 'What is the status of my property tax appeal?' };
  }
  // The seasonal-checklist branch inside MAINTENANCE_STATUS only activates on a seasonal
  // keyword in the message (maintenance.handler.ts); forcing the operation still requires it.
  if (pathname === '/dashboard/seasonal') {
    return { operationId: 'MAINTENANCE_STATUS', message: 'What is on my seasonal checklist?' };
  }
  return null;
}

// Group B, health-factor checklist slice (gap audit §17). A health-insight Home Action with no
// matched inventory item routes here (homeActionSourcePromotion.service.ts's buildInsightAction),
// e.g. the reported "See age-related checklist" case. Unlike Group A, no existing Ask operation
// covers this content, so it is rendered inline (see healthFactorChecklist.ts) rather than routed.
export function isHealthFactorFocusHref(href: string | undefined): boolean {
  if (!href) return false;
  const parsed = parseHomeActionHref(href);
  if (!parsed) return false;
  return /^\/dashboard\/properties\/[^/]+\/focus\/health\/[^/]+$/.test(parsed.pathname);
}

// Group C (gap audit §17): whole-feature/stateful tools where navigation is fundamentally
// correct -- the Risk Premium Optimizer mitigation plan, a Renovation Case, the Sale Case tool,
// Capital Timeline, and Savings & Benefits' in-progress (has-actionId) resume case. Unlike
// Group A/B, the fix here is not to change the destination -- it is to stop presenting an
// out-of-Ask navigation as the bare PRIMARY action, since the SUMMARY/GROUPED_LIST content
// above it is the actual answer and this is an honest secondary escape hatch to the full tool.
// A SAFETY_EMERGENCY renovation/project action is excluded: its urgency should stay visually
// PRIMARY regardless of which group its destination falls into.
export function isGroupCWholeToolDestination(action: RankedHomeAction): boolean {
  if (action.lineageId.startsWith('mitigation-plan:')) return true;
  if (action.governance.safetyTier === 'SAFETY_EMERGENCY') return false;
  const parsed = parseHomeActionHref(action.primaryCta.href);
  if (!parsed) return false;
  const { pathname, params } = parsed;
  if (/^\/dashboard\/properties\/[^/]+\/renovations\/[^/]+$/.test(pathname)) return true;
  if (propertyToolPath('sale-case').test(pathname)) return true;
  if (propertyToolPath('capital-timeline').test(pathname)) return true;
  if (propertyToolPath('savings-benefits').test(pathname) && params.has('actionId')) return true;
  // Weather/environment preparation: the checklist is answered inline, but the step tracker (check off, mark not
  // applicable) only exists on the preparation page, which returns to Ask (`from=ask`); so the link stays, as secondary.
  if (/^\/dashboard\/properties\/[^/]+\/environment-report(?:\/preparation)?$/.test(pathname)) return true;
  return false;
}

function isProviderServiceHandoff(href: string | undefined): boolean {
  if (!href) return false;
  const parsed = parseHomeActionHref(href);
  return Boolean(parsed && parsed.pathname === '/dashboard/providers' && parsed.params.get('intent') === 'service-booking');
}

// Group D (gap audit §17), repair/replace decision slice only. The other Group D destination --
// the generic financial/weather guided-journey continuation (homeActionSourcePromotion.service.ts's
// "journey" producer, href resolved per journey type via resolveGuidanceHref) -- genuinely has no
// existing Ask operation that reads a specific GuidanceJourney's current-step state
// (GUIDANCE_JOURNEYS_LIST only lists all journeys with a still-external href per item); building
// that is real new-operation work, not done here. The repair/replace decision, by contrast,
// already has a fully-capable operation: REPLACEMENT_GUIDANCE (non-HVAC items) delegates
// internally to the durable HVAC Decision Platform for HVAC items via hvacDecisionStartResult,
// which is the SAME "continue the tracked HVAC decision" content this Home Action's own copy
// already promises. Identified by lineageId prefix, not href -- the producer's href varies (a
// bare item page, or a guidance-overview journey URL) depending on whether an active guided
// journey exists for the item, but the underlying decision content is the same either way.
const REPAIR_REPLACE_LINEAGE_PREFIXES = [
  'repair-replace:',
  'appliance-repair-replace:',
  // Capital Timeline Home Actions use the same exact INVENTORY_ITEM subject
  // and already promise a replacement-planning decision. Keep that decision
  // in Ask through REPLACEMENT_GUIDANCE instead of reopening the desktop tool.
  'home-capital-timeline-window:',
];

function resolveGroupDReplacementGuidanceRouting(
  action: RankedHomeAction,
): FocusedAskRouting | null {
  if (!REPAIR_REPLACE_LINEAGE_PREFIXES.some((prefix) => action.lineageId.startsWith(prefix))) return null;
  const subject = action.presentation?.subject;
  if (!subject || subject.kind !== 'INVENTORY_ITEM') return null;
  return { operationId: 'REPLACEMENT_GUIDANCE', entityType: 'INVENTORY_ITEM', entityId: subject.id, message: `Should I repair or replace ${subject.label}?` };
}

// Group E (gap audit §17; FRD v1.169): accepted Operational Work. appendAcceptedOperationalWork
// (homeActions.service.ts) is a producer the original 27-site classification never covered -- it is a
// different file from homeActionSourcePromotion.service.ts -- so its "Open work" CTA (href
// /dashboard/properties/:id/home-operations?focusWorkItemId=...&openManage=1) still navigated out of Ask.
// OPERATIONAL_WORK_UPDATE already resolves the exact item from launchContext.entityId and runs the same
// confirmation-gated transitions the desktop card offers, so the CTA becomes those declared actions. What is
// offered mirrors the card's own governed `feedbackControls` (COMPLETE is only there when the work is
// completion-eligible); messages deliberately omit the title, because the handler infers the verb from the
// message with a loose pattern a title like "Finish the deck" would confuse. A reported completion is not a
// terminal state: Ask offers the governed verify/reopen decisions inline. Verification is limited to evidence
// tiers where an explicit homeowner attestation is sufficient; regulated and safety work must use stronger
// domain evidence and therefore only exposes the safe reopen action here.
function missingDetailLabels(action: RankedHomeAction): string[] {
  return [...new Set([
    ...(action.recommendationResponse.missingFacts ?? []),
    ...(action.confidence.missing ?? []),
  ].map((value) => value.trim()).filter(Boolean))].slice(0, 5);
}

function inventoryCorrectionMessageForMissingDetails(_labels: readonly string[]): string {
  // This CTA represents completion, not a request to correct one named fact.
  // Keeping the message field-agnostic lets every inventory category open the
  // same bounded multi-field form. Explicit single-field actions still name
  // their field and retain the existing correction confirmation.
  return 'Complete the missing details for this inventory item.';
}

function resolveAcceptedWorkActions(action: RankedHomeAction, canContribute: boolean) {
  const workItem = action.workItem;
  if (!canContribute || !workItem || action.presentation?.variant !== 'ACCEPTED_WORK') return null;
  const common = {
    interactionType: 'START_WORKFLOW' as const,
    operationId: 'OPERATIONAL_WORK_UPDATE',
    entityType: 'WORK_ITEM',
    entityId: workItem.id,
  };
  if (workItem.state === 'REPORTED_COMPLETE') {
    const attestationCanVerify = ['LOW_CONSEQUENCE', 'MATERIAL_FINANCIAL'].includes(action.governance.safetyTier);
    return [
      ...(attestationCanVerify ? [{ ...common, id: `home-action-verify-${action.id}`, label: 'Confirm completion', message: 'Verify this reported completion; it is working as expected.', style: 'PRIMARY' as const }] : []),
      { ...common, id: `home-action-reopen-${action.id}`, label: 'Still needs attention', message: 'Reopen this reported completion.', style: (attestationCanVerify ? 'SECONDARY' : 'PRIMARY') as 'PRIMARY' | 'SECONDARY' },
    ];
  }
  const recommendationDegraded = action.recommendationResponse.status !== 'AVAILABLE';
  const missingDetails = recommendationDegraded ? missingDetailLabels(action) : [];
  const subject = action.presentation.subject;
  const missingDetailsAction = recommendationDegraded
    ? subject?.kind === 'INVENTORY_ITEM'
      ? {
        id: `home-action-missing-details-${action.id}`,
        label: 'Add missing details',
        interactionType: 'START_WORKFLOW' as const,
        message: inventoryCorrectionMessageForMissingDetails(missingDetails),
        operationId: 'INVENTORY_ITEM_CORRECT' as const,
        entityType: 'INVENTORY_ITEM',
        entityId: subject.id,
        style: 'PRIMARY' as const,
      }
      : {
        id: `home-action-missing-details-${action.id}`,
        label: 'Add missing details',
        interactionType: 'START_WORKFLOW' as const,
        // No typed asset survived into this legacy work item. Keep the correction scoped to inventory and let
        // INVENTORY_ITEM_CORRECT either resolve this exact display label or ask which equipment item is meant;
        // whole-property completeness can select an unrelated area such as Location and must not be substituted.
        message: `Complete the missing details for inventory item "${action.presentation.subject?.label ?? action.signal}".`,
        operationId: 'INVENTORY_ITEM_CORRECT' as const,
        style: 'PRIMARY' as const,
      }
    : null;
  const controls = new Set<string>(action.feedbackControls);
  const legalStatusChanges = legalUserWorkItemTransitions({ state: workItem.state, safetyTier: action.governance.safetyTier });
  const actions = [
    ...(missingDetailsAction ? [missingDetailsAction] : []),
    ...(controls.has('COMPLETE') ? [{ ...common, id: `home-action-complete-${action.id}`, label: 'Mark complete', message: 'Complete this work item.', style: (missingDetailsAction ? 'SECONDARY' : 'PRIMARY') as 'PRIMARY' | 'SECONDARY' }] : []),
    ...(controls.has('SNOOZE') ? [{ ...common, id: `home-action-snooze-${action.id}`, label: 'Snooze reminders', message: 'Snooze this work item.', style: (controls.has('COMPLETE') || missingDetailsAction ? 'SECONDARY' : 'PRIMARY') as 'PRIMARY' | 'SECONDARY' }] : []),
    ...(workItemChangeable(workItem)
      ? [{ id: `home-action-reschedule-${action.id}`, label: 'Change due date', message: WORK_ITEM_MESSAGES.RESCHEDULE, interactionType: 'START_WORKFLOW' as const, operationId: 'HOME_WORK_ITEM_COMMAND', entityType: WORK_ITEM_ENTITY_TYPE, entityId: workItem.id, style: 'SECONDARY' as const }]
      : []),
    ...(legalStatusChanges.length > 0
      ? [{ id: `home-action-status-${action.id}`, label: 'Update status', message: WORK_ITEM_MESSAGES.UPDATE_STATUS, interactionType: 'START_WORKFLOW' as const, operationId: 'HOME_WORK_ITEM_COMMAND', entityType: WORK_ITEM_ENTITY_TYPE, entityId: workItem.id, style: 'SECONDARY' as const }]
      : []),
  ];
  return actions.length ? actions : null;
}

// Group B (gap audit §17), resolution-center capture slice. The reclassification note above (see
// "Group B re-classification" comment on isHealthFactorFocusHref) found this third Group B shape:
// a `CORRECT_FACT` CTA whose href is literally `/dashboard/resolution-center` (the
// home-digital-twin-fact-review producer in homeActionSourcePromotion.service.ts, covering HVAC/
// water heater/roof/appliance lifecycle facts alike -- one producer, many components) carries a
// `propertyContextFeature` ref that is exactly what ResolutionCenterClient.tsx's own
// PropertyContextCapturePanel already consumes (its `canCaptureResolutionInline` uses this same
// CORRECT_FACT + propertyContextFeature test). Rather than porting that Sheet/drawer into Ask, this
// reuses Ask's OWN generic inline-capture contract (AskCaptureRequest, the same mechanism
// HOME_SAVINGS/OWNERSHIP_COSTS/CAPITAL_RESERVE_PLAN already drive from evaluateFeatureContext) --
// the missing fact is asked and answered as a chat-native capture card, no new frontend surface.
export function isPropertyContextCaptureAction(action: RankedHomeAction): boolean {
  return Boolean(
    action.primaryCta.kind === 'CORRECT_FACT'
      && action.propertyContextFeature?.featureKey
      && action.propertyContextFeature?.operationKey,
  );
}

// Group B (gap audit §17): recall review and inspection-finding review. Both were classified as
// "no existing operation covers this" in the original audit; inspection-finding review turned out,
// on inspection, to already have a fully-built read+write operation (INSPECTION_FINDINGS/
// INSPECTION_FINDING_UPDATE, complete with confirm-gated accept/dismiss/resolve item actions) --
// only routing was missing, so this is a Group-A-style fix, not new-operation work. Recall review
// had no covering operation at all, so RECALL_REVIEW (recallReview.handler.ts) was built read-only;
// confirm/dismiss/resolve mutations are a deferred follow-up noted in that file.
function resolveGroupBRecordReviewRouting(action: RankedHomeAction): FocusedAskRouting | null {
  if (action.lineageId.startsWith('recall:')) {
    return { operationId: 'RECALL_REVIEW', message: 'Show my open recall matches' };
  }
  const parsed = parseHomeActionHref(action.primaryCta.href);
  // Matches both the reported single-finding href (/inspection-hub/{reportId}?findingId=...) and
  // the no-finding fallback (/inspection-hub/open-items) -- INSPECTION_FINDINGS shows the same
  // property-scoped list regardless, so both resolve to the same in-Ask answer.
  if (parsed && /^\/dashboard\/properties\/[^/]+\/inspection-hub\/[^/]+$/.test(parsed.pathname)) {
    return { operationId: 'INSPECTION_FINDINGS', message: 'Show my open inspection findings' };
  }
  return null;
}

// Group D (guided journey continuation, Phase 1; FRD ASK_COZY_GUIDED_JOURNEY_CONTINUATION_FRD section 3.5): an action
// tied to a guided journey continues it in Ask through GUIDANCE_JOURNEY_CONTINUE, a read of that one journey. It
// completes nothing (steps finish in their tools), so the page link stays as the secondary way in.
function resolveGroupDJourneyRouting(action: RankedHomeAction): FocusedAskRouting | null {
  if (!action.relatedJourneyId) return null;
  return { operationId: 'GUIDANCE_JOURNEY_CONTINUE', entityType: 'GUIDANCE_JOURNEY', entityId: action.relatedJourneyId, message: 'Continue this guided journey.' };
}

// Ownership-cost change (producer `ownership-cost-change:`): the focused answer already carries the observed change and
// its evidence, and OWNERSHIP_COSTS shows the current per-category breakdown in Ask. The producer's destination is a
// category tool (coverage, HOA, financing, reserve plan, ...), kept as the secondary link. A refinance-lever action
// keeps its own, more specific Group A routing (mortgage-refinance-radar) and never reaches this.
function resolveOwnershipCostChangeRouting(action: RankedHomeAction): FocusedAskRouting | null {
  if (!action.lineageId.startsWith('ownership-cost-change:')) return null;
  return { operationId: 'OWNERSHIP_COSTS', message: 'Show my home ownership costs', label: 'Show my ownership costs', keepLinkAsSecondary: true };
}

// Health insight matched to one inventory item: its destination is the guidance-overview tool for that item
// (`itemId` in the href; a `journeyId` instead means a started journey, handled by the journey routing). Ask shows
// the exact item record inline; the tool stays as the secondary link because it is a stateful journey.
function resolveMatchedItemHealthRouting(action: RankedHomeAction): FocusedAskRouting | null {
  if (!action.lineageId.startsWith('health-insight:')) return null;
  const parsed = parseHomeActionHref(action.primaryCta.href);
  if (!parsed || !propertyToolPath('guidance-overview').test(parsed.pathname) || parsed.params.has('journeyId')) return null;
  const itemId = parsed.params.get('itemId');
  if (!itemId) return null;
  return {
    operationId: 'INVENTORY_LOOKUP',
    message: 'Show this inventory item in my Home Record.',
    entityType: 'INVENTORY_ITEM',
    entityId: itemId,
    label: 'Review this item',
    keepLinkAsSecondary: true,
  };
}

const WORK_EVIDENCE_STATUS: Record<string, string> = { PENDING: 'Awaiting review', VERIFIED: 'Verified', REJECTED: 'Not accepted' };
export const WORK_EVIDENCE_KIND_LABELS: Record<string, string> = {
  DOCUMENT: 'Document', HOME_EVENT: 'Timeline event', PROPERTY_FACT: 'Home fact', USER_ATTESTATION: 'Your confirmation',
  DOMAIN_COMPLETION_RECORD: 'Completion record', SYSTEM_DERIVATION: 'Derived by Cozy',
};
export const workEvidenceStatusLabel = (status: string): string => WORK_EVIDENCE_STATUS[status] ?? status;

const WITHDRAWABLE_KINDS = new Set(['DOCUMENT', 'HOME_EVENT', 'PROPERTY_FACT']);
// Evidence actions all run the existing confirmation-gated work-item form flow: pick an existing record (or evidence to withdraw), review, consent.
// Regulated and safety work calls the same attach "Submit completion evidence"; it records pending evidence and never marks the work complete.
function workEvidenceActions(action: RankedHomeAction, completionNeedsEvidence: boolean, hasRemovable: boolean) {
  const base = { interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_WORK_ITEM_COMMAND', entityType: WORK_ITEM_ENTITY_TYPE, entityId: action.workItem!.id };
  return [
    completionNeedsEvidence
      ? { ...base, id: `home-action-submit-evidence-${action.id}`, label: 'Submit completion evidence', message: WORK_ITEM_MESSAGES.SUBMIT_COMPLETION_EVIDENCE, style: 'PRIMARY' as const }
      : { ...base, id: `home-action-attach-existing-${action.id}`, label: 'Attach an existing record', message: WORK_ITEM_MESSAGES.ATTACH_EXISTING, style: 'SECONDARY' as const },
    ...(hasRemovable ? [{ ...base, id: `home-action-remove-evidence-${action.id}`, label: 'Remove evidence', message: WORK_ITEM_MESSAGES.REMOVE_EVIDENCE, style: 'QUIET' as const }] : []),
  ];
}

// Evidence already on the work item, plus (contributors and owners only) the one row where a photo or document can be added.
// What counts depends on the work's safety tier, stated in the row so nobody uploads a photo expecting it to close regulated work.
function buildWorkEvidenceSection(action: RankedHomeAction, evidence: NonNullable<NonNullable<Parameters<typeof buildFocusedHomeActionGuidance>[4]>['workEvidence']>, canContribute: boolean) {
  const policy = COMPLETION_EVIDENCE_POLICY.find((entry) => entry.safetyTier === action.governance.safetyTier);
  const guidance = policy?.attestation === 'INSUFFICIENT'
    ? `${policy.minimumCompletionBehavior} Evidence you add here is reviewed by the record that governs this work; it does not close it.`
    : 'Add a photo or document that shows what was done. It is reviewed before it is attached.';
  const items = [
    ...evidence.map((entry) => ({
      id: `${action.id}-evidence-${entry.id}`, title: entry.label, description: null,
      meta: [WORK_EVIDENCE_KIND_LABELS[entry.kind] ?? entry.kind, ...(entry.observedAt ? [entry.observedAt] : [])],
      status: workEvidenceStatusLabel(entry.status), href: null,
    })),
    ...(canContribute && action.workItem ? [{
      id: action.workItem.id, title: 'Add a photo or document', description: guidance, meta: [], status: null, href: null,
      entityType: 'OPERATIONAL_WORK_ITEM', evidenceTarget: true,
      actions: workEvidenceActions(action, policy?.attestation === 'INSUFFICIENT', evidence.some((entry) => WITHDRAWABLE_KINDS.has(entry.kind) && entry.status !== 'VERIFIED')),
    }] : []),
  ];
  return items.length ? { id: 'work-evidence', title: 'Evidence', count: evidence.length, items } : null;
}

function focusedTitle(action: RankedHomeAction): string {
  return (action.presentation?.headline ?? action.recommendedAction)
    .trim()
    .replace(/\s+preparation$/i, '')
    .replace(/[.!?]+$/g, '');
}

export function focusedHomeActionQuestion(action: RankedHomeAction): string {
  const title = focusedTitle(action);
  if (
    (action.presentation?.variant === 'WEATHER_ALERT' || action.presentation?.variant === 'ENVIRONMENT_PREPARATION')
    && /multi-day heat risk/i.test(title)
  ) {
    return 'How should I prepare for the multi-day heat risk at this home?';
  }
  if (action.presentation?.variant === 'WEATHER_ALERT' || action.presentation?.variant === 'ENVIRONMENT_PREPARATION') {
    return `How should I prepare for the ${title.toLowerCase()} at this home?`;
  }
  return `What should I do next for “${title}”?`;
}

export function focusedHomeActionCategory(action: RankedHomeAction): {
  categoryId: 'MAINTAIN' | 'PROTECT' | 'SAVE' | 'PLAN_MONITOR';
  categoryLabel: 'Maintain' | 'Protect' | 'Save' | 'Plan';
} {
  if (['INCIDENT', 'RECALL', 'COVERAGE'].includes(action.source.kind)) return { categoryId: 'PROTECT', categoryLabel: 'Protect' };
  if (action.source.kind === 'SAVINGS_BENEFITS') return { categoryId: 'SAVE', categoryLabel: 'Save' };
  if (['PROJECT', 'SALE_PREP'].includes(action.source.kind)) return { categoryId: 'PLAN_MONITOR', categoryLabel: 'Plan' };
  return { categoryId: 'MAINTAIN', categoryLabel: 'Maintain' };
}

export function buildFocusedHomeActionGuidance(
  action: RankedHomeAction,
  contextVersion: string | null,
  propertyFacts?: HealthFactorChecklistProperty,
  captureRequest?: AskCaptureRequest | null,
  options: {
    canContribute?: boolean;
    policyConflict?: ConflictedInsurancePolicyTerm | null;
    // The feature a derived inline capture targets (health-insight data gaps); falls back to the action's own.
    captureFeature?: { featureKey: string; operationKey: string; operationInput?: Record<string, unknown> } | null;
    // Appliances recorded for this home, when this is the Appliances insight; null/undefined otherwise.
    applianceCount?: number | null;
    // First recorded appliance still missing a purchase date (same filter as the producer); lets "Complete appliance
    // details" continue in Ask through the single-item inventory correction instead of the bulk edit page.
    applianceNeedingDetails?: { id: string; name: string } | null;
    // Evidence already recorded on this action's work item (loaded by the handler); undefined when none was loaded.
    workEvidence?: Array<{ id: string; label: string; kind: string; status: string; observedAt: string | null }>;
  } = {},
): AskOperationResult {
  const title = focusedTitle(action);
  const groupARouting = resolveGroupAAskRouting(action.primaryCta.href);
  const groupDRouting = !groupARouting ? resolveGroupDReplacementGuidanceRouting(action) : null;
  const groupBRecordReviewRouting = !groupARouting && !groupDRouting ? resolveGroupBRecordReviewRouting(action) : null;
  const noEarlierRouting = !groupARouting && !groupDRouting && !groupBRecordReviewRouting;
  const ownershipCostRouting = noEarlierRouting ? resolveOwnershipCostChangeRouting(action) : null;
  const matchedItemHealthRouting = noEarlierRouting && !ownershipCostRouting ? resolveMatchedItemHealthRouting(action) : null;
  const specificRouting = groupARouting ?? groupDRouting ?? groupBRecordReviewRouting ?? ownershipCostRouting ?? matchedItemHealthRouting;
  const checklist = !specificRouting && propertyFacts && isHealthFactorFocusHref(action.primaryCta.href)
    ? resolveHealthFactorChecklist(action.signal, propertyFacts)
    : null;
  const acceptedWorkActions = !specificRouting && !checklist ? resolveAcceptedWorkActions(action, options.canContribute === true) : null;
  const policyConflictSection = !specificRouting && !checklist && !acceptedWorkActions && options.policyConflict?.conflicts.length
    ? buildPolicyConflictSection(options.policyConflict, options.canContribute === true)
    : null;
  // Lowest priority: a journey-linked action that has a more specific inline answer keeps that answer.
  const groupDJourneyRouting = !specificRouting && !checklist && !acceptedWorkActions && !policyConflictSection ? resolveGroupDJourneyRouting(action) : null;
  const routing = specificRouting ?? groupDJourneyRouting;
  // Resolvable inline only when the conflict is shown with its actions; otherwise the (exactly targeted) link stays.
  const policyConflictResolvableInline = Boolean(policyConflictSection && options.canContribute === true);
  // Appliances insight: the existing inventory-create workflow, one item at a time. The bulk form stays as the
  // secondary link -- it is bulk administration, which the decisions keep as a page destination.
  const applianceAddAction = !routing && !checklist && !acceptedWorkActions && !policyConflictSection
    && options.canContribute === true && typeof options.applianceCount === 'number' && isAppliancesInsight(action)
    ? {
      id: `home-action-add-appliance-${action.id}`,
      label: options.applianceCount > 0 ? 'Add another appliance' : 'Add an appliance',
      interactionType: 'START_WORKFLOW' as const,
      message: INVENTORY_ADD_ACTION_MESSAGE,
      operationId: 'INVENTORY_ITEM_CREATE',
      style: 'PRIMARY' as const,
    }
    : null;
  const completeApplianceAction = applianceAddAction && options.applianceNeedingDetails
    ? {
      id: `home-action-complete-appliance-${action.id}`,
      label: 'Complete appliance details',
      interactionType: 'START_WORKFLOW' as const,
      message: inventoryCorrectionMessageForMissingDetails([]),
      operationId: 'INVENTORY_ITEM_CORRECT' as const,
      entityType: 'INVENTORY_ITEM',
      entityId: options.applianceNeedingDetails.id,
      style: 'PRIMARY' as const,
    }
    : null;
  // A reviewed personalization recommendation is fully explained in this answer (headline, reason, evidence), so the
  // personalization page link is a redundant round trip out of Ask; omit it like the inline checklist's link.
  const isInlinePersonalizationReview = !routing && !checklist && !acceptedWorkActions && !policyConflictSection
    && !applianceAddAction && action.lineageId.startsWith('personalization:');
  const policyConflictReadOnly = Boolean(policyConflictSection) && !policyConflictResolvableInline;
  const isGroupCDestination = !routing && !checklist && isGroupCWholeToolDestination(action);
  const isProviderHandoff = !routing && !checklist && isProviderServiceHandoff(action.primaryCta.href);
  const hasFeatureCapture = !routing && !checklist && !acceptedWorkActions && !policyConflictSection && !applianceAddAction && Boolean(captureRequest);
  const routingEntity = routing?.entityType && routing.entityId
    ? { entityType: routing.entityType, entityId: routing.entityId }
    : {};
  const primaryAction = routing
    ? {
      id: `home-action-primary-${action.id}`,
      label: routing.label ?? action.primaryCta.label,
      interactionType: 'START_WORKFLOW' as const,
      message: routing.message,
      operationId: routing.operationId,
      ...routingEntity,
      style: 'PRIMARY' as const,
    }
    : {
      id: `home-action-primary-${action.id}`,
      label: isProviderHandoff ? 'Continue to provider search' : action.primaryCta.label,
      href: action.primaryCta.href,
      // The checklist is now answered inline (see the `checklist` section below), so the
      // traditional page becomes an optional escape hatch rather than the sole destination.
      // A Group C whole-tool destination is honestly secondary for the same reason -- the
      // SUMMARY/GROUPED_LIST content above it is the actual answer, navigation is correct but
      // not the primary action. Same for a Group B feature-capture case: the missing fact is now
      // asked inline as a captureRequest card, so the resolution-center escape hatch is optional.
      // A policy conflict shown read-only (viewer) is likewise answered above; the link is only the way to the full tool.
      style: checklist || isGroupCDestination || hasFeatureCapture || isProviderHandoff || policyConflictReadOnly ? 'SECONDARY' as const : 'PRIMARY' as const,
    };

  const timing = action.timing.dueAt
    ? `${Date.parse(action.timing.dueAt) < Date.now() ? 'Overdue · ' : ''}Due ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(action.timing.dueAt))}`
    : action.timing.rationale;
  const keyFacts = (action.presentation?.keyFacts ?? []).filter((fact) =>
    !/^(?:source|execution|task|work state)$/i.test(fact.label.trim()),
  );
  const groupedDetailFacts: Array<{ label: string; value: string; groupLabel: string }> = action.presentation?.variant === 'ASSET_LIFECYCLE'
    ? (action.presentation.factGroups ?? []).flatMap((group) => group.facts.map((fact) => ({
      label: fact.label,
      value: fact.value,
      groupLabel: group.label,
    })))
    : [];
  const evidenceSection = action.workItem && action.presentation?.variant === 'ACCEPTED_WORK' && options.workEvidence
    ? buildWorkEvidenceSection(action, options.workEvidence, options.canContribute === true)
    : null;
  const detailFacts: Array<{ label: string; value: string; groupLabel: string }> = groupedDetailFacts.length > 0
    ? groupedDetailFacts
    : keyFacts.map((fact) => ({ label: fact.label, value: fact.value, groupLabel: 'Home details' }));
  const isPreparation = action.presentation?.variant === 'ENVIRONMENT_PREPARATION';
  const preparationFacts = isPreparation
    ? action.presentation?.factGroups
      .find((group) => /preparation|checklist/i.test(group.label))
      ?.facts ?? []
    : [];
  const recommendationDegraded = action.recommendationResponse.status !== 'AVAILABLE';
  const missingDetails = recommendationDegraded ? missingDetailLabels(action) : [];
  const acceptedWorkNeedsDetails = action.presentation?.variant === 'ACCEPTED_WORK' && recommendationDegraded;
  const recommendedAction = acceptedWorkNeedsDetails
    ? missingDetails.length > 0
      ? `Add the missing details to continue: ${missingDetails.join(', ')}.`
      : 'Add or update the missing home details to continue.'
    : action.recommendedAction;
  const preparationItems = preparationFacts.length
    ? preparationFacts.map((fact, index) => ({
      id: `${action.id}-preparation-${index + 1}`,
      title: fact.value,
      description: null,
      meta: [fact.label],
      status: null,
      href: null,
    }))
    : [{
      id: action.id,
      title: recommendedAction,
      description: action.expectedOutcome,
      meta: action.id.startsWith('activation:') || action.signal === ACTIVATION_CONTEXT_SIGNAL ? [timing] : [timing, `${action.confidence.label.toLowerCase()} confidence`],
      status: action.state,
      href: null,
    }];
  const boundaryParts = [
    action.governance.emergencyEscalation,
    action.governance.conservativeFallback,
    action.governance.professionalBoundary,
    action.recommendationResponse.status === 'AVAILABLE' ? null : action.recommendationResponse.safeNextAction,
  ].filter((value): value is string => Boolean(value));

  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY',
    id: 'focused-home-action-summary',
    title,
    body: sentence(action.presentation?.summary ?? action.whyItMatters),
    tone: action.governance.safetyTier === 'SAFETY_EMERGENCY' ? 'CRITICAL' : action.priority === 'NOW' ? 'CAUTION' : 'DEFAULT',
    actions: [],
  }, {
    type: 'GROUPED_LIST', filters: [],
    id: 'focused-home-action-guidance',
    title: isPreparation ? 'Prepare this home' : 'What to do next',
    description: isPreparation
      ? `${timing}. These steps come from the preparation plan for this home.`
      : 'Guidance for the Home Action you selected.',
    sections: [{
      id: 'next-step',
      title: isPreparation ? 'Preparation checklist' : 'Recommended next step',
      count: preparationItems.length,
      items: preparationItems,
    }, {
      id: 'why-it-matters',
      title: isPreparation ? 'Why this matters for this home' : 'Why this matters',
      count: 1,
      items: [{
        id: `${action.id}-why`,
        title: action.signal,
        description: action.whyItMatters,
        meta: [],
        status: null,
        href: null,
      }],
    }, ...(detailFacts.length ? [{
      id: 'known-details',
      title: isPreparation ? 'Forecast and home details' : 'Known details',
      count: detailFacts.filter((fact) => !isPreparation || fact.label !== 'Preparation').length,
      items: detailFacts.filter((fact) => !isPreparation || fact.label !== 'Preparation').map((fact, index) => ({
        id: `${action.id}-fact-${index}`,
        title: fact.label,
        description: fact.value,
        meta: groupedDetailFacts.length > 0 ? [fact.groupLabel] : [],
        status: null,
        href: null,
      })),
    }] : []), ...(evidenceSection ? [evidenceSection] : []), ...(checklist ? [{
      id: 'checklist',
      title: checklist.title,
      count: checklist.items.length,
      items: checklist.items.map((item) => ({
        id: `${action.id}-checklist-${item.id}`,
        title: item.system,
        description: item.action,
        condition: item.ageNote,
        meta: [urgencyLabel(item.urgency)],
        status: null,
        href: null,
      })),
    }] : []), ...(policyConflictSection ? [policyConflictSection] : [])],
    // The inline checklist IS the destination page's content, so linking back to it is a redundant
    // round trip out of Ask -- omit the action entirely rather than demote it.
    actions: (() => {
      const isSeasonal = action.presentation?.variant === 'SEASONAL_CHECKLIST' || action.presentation?.group?.kind === 'SEASONAL_CHECKLIST';
      const isAssetLifecycle = action.presentation?.variant === 'ASSET_LIFECYCLE';
      const cleanTitle = title.replace(/\.+$/, '');
      const baseActions = checklist || policyConflictResolvableInline || hasFeatureCapture || isInlinePersonalizationReview
        ? []
        : acceptedWorkActions ?? (routing?.keepLinkAsSecondary
          ? [primaryAction, { id: `home-action-link-${action.id}`, label: action.primaryCta.label, href: action.primaryCta.href, style: 'SECONDARY' as const }]
          : completeApplianceAction
          ? [completeApplianceAction, { ...applianceAddAction!, style: 'SECONDARY' as const }]
          : applianceAddAction ? [applianceAddAction, { ...primaryAction, style: 'SECONDARY' as const }] : [primaryAction]);
      const extraActions: Array<{ id: string; label: string; interactionType: 'START_WORKFLOW'; message: string; operationId: 'MAINTENANCE_TASK_CREATE' | 'SERVICE_PRICE_CHECK_RUN' | 'QUOTE_COMPARISON_REVIEW'; style: 'SECONDARY' }> = [];
      if (isSeasonal && options.canContribute) {
        extraActions.push({ id: `home-action-create-task-${action.id}`, label: 'Add maintenance task', interactionType: 'START_WORKFLOW', message: `Create a maintenance task for ${cleanTitle}`, operationId: 'MAINTENANCE_TASK_CREATE', style: 'SECONDARY' });
      }
      if (isAssetLifecycle && options.canContribute) {
        extraActions.push({ id: `home-action-price-check-${action.id}`, label: 'Check fair service price', interactionType: 'START_WORKFLOW', message: `Check fair service price for ${cleanTitle}`, operationId: 'SERVICE_PRICE_CHECK_RUN', style: 'SECONDARY' });
        extraActions.push({ id: `home-action-compare-quotes-${action.id}`, label: 'Compare quotes', interactionType: 'START_WORKFLOW', message: 'Compare contractor quotes for this home', operationId: 'QUOTE_COMPARISON_REVIEW', style: 'SECONDARY' });
      }
      return [...baseActions, ...extraActions];
    })(),
  }, {
    type: 'EVIDENCE',
    id: 'focused-home-action-evidence',
    title: 'Evidence for this guidance',
    items: action.evidence.map((evidence) => ({
      label: evidence.label,
      source: evidence.source,
      observedAt: evidence.observedAt,
    })),
  }];

  if (acceptedWorkNeedsDetails) {
    blocks.splice(2, 0, {
      type: 'LIMITATION',
      id: 'focused-home-action-missing-details',
      title: 'Details needed before a confident recommendation',
      body: options.canContribute === false
        ? missingDetails.length > 0
          ? `Missing: ${missingDetails.join(', ')}. An owner or contributor must update these details before Ask can recompute this recommendation.`
          : 'The stored work item does not identify the exact missing fields. An owner or contributor must review and update the home record before Ask can recompute this recommendation.'
        : missingDetails.length > 0
          ? `Missing: ${missingDetails.join(', ')}. Add or correct these details, then Ask will recompute this same Home Action from the updated record.`
          : 'The stored work item does not identify the exact missing fields. Choose Add missing details to select the information to update; Ask will then recompute this same Home Action from the updated record.',
      severity: 'CAUTION',
    });
  }

  if (boundaryParts.length) {
    blocks.push({
      type: 'BOUNDARY',
      id: 'focused-home-action-boundary',
      title: action.governance.safetyTier === 'SAFETY_EMERGENCY' ? 'Safety boundary' : 'Review before acting',
      body: boundaryParts.map(sentence).join(' '),
      severity: action.governance.safetyTier === 'SAFETY_EMERGENCY' ? 'EMERGENCY' : action.governance.safetyTier === 'LOW_CONSEQUENCE' ? 'INFO' : 'CAUTION',
      suggestions: [],
    });
  }

  const limited = action.confidence.label === 'LOW' || action.recommendationResponse.status !== 'AVAILABLE';
  return {
    status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: limited ? action.recommendationResponse.reasonCode : 'HOME_ACTION_FOCUSED_GUIDANCE',
    contextVersion,
    parameters: {
      focusedHomeActionId: action.id,
      // Lets askCapture.ts's HOME_ACTIONS capture-submission branch write to (and recompute) the
      // SAME feature this specific action evaluated, instead of the generic HOME_ACTIONS/VIEW_FEED
      // scope the unfocused Home Actions list uses.
      ...(hasFeatureCapture && (options.captureFeature ?? action.propertyContextFeature) ? { captureFeature: options.captureFeature ?? action.propertyContextFeature } : {}),
    },
    blocks,
    ...(hasFeatureCapture && captureRequest ? { captureRequests: [captureRequest] } : {}),
    // The generic HOME_ACTIONS -> MAINTENANCE_STATUS handoff ("Understand maintenance status") is
    // unrelated to the one action being viewed, and the recommended step is already the first
    // section above -- offering it again as a "Suggested next step" only misleads.
    suppressSkillHandoff: true,
    suggestions: [],
  };
}
