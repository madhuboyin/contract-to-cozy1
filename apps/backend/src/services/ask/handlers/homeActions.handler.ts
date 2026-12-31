// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HouseholdRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { type AskCaptureRequest, type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { buyerPlanContextProvider } from '../../skills/context/buyerPlanContext.provider';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { getHomeActionFeed, type HomeActionEmptyStateReason } from '../../homeActions.service';
import { sharedTurnHomeFeed } from '../../turnHomeFeed';
import { buildBuyerPlanHomeActionsResult } from '../askBuyerPlanPresentation';
import { resolveHomeActionsFollowUp } from '../homeActionsFollowUp';
import { policyConflictTermIdFromLineage } from '../policyConflictPresentation';
import { deriveActivationContextCapture, dismissedActivationRequirements, isActivationContextAction } from '../support/activationContextCapture';
import { deriveHealthGapCapture, healthGapProgress, isActivationContextActionTitle, isAppliancesInsight, isHealthGapActionTitle } from '../healthGapCapture';
import { getConflictedInsurancePolicyTerms } from '../../coverageConflict.service';
import { calendarAwareTimeZone, calendarDay, humanDate } from '../askFormatting';
import { getAskPropertyTimezone } from '../askExecutionContext';
import { ensurePropertyAccess, MAX_RESULT_ITEMS, propertyLabel } from '../askHandlerSupport';
import { buildPriorityListView, derivePriorityListItemState } from '../../decisionPlatform/priorityListPolicy';
import { getSuppressedHomeActionIds } from '../../decisionPlatform/homeActionUsefulnessFeedback.service';
import { buildFocusedHomeActionGuidance, WORK_EVIDENCE_KIND_LABELS, homeActionPriorityFilter, isHealthFactorFocusHref, isPropertyContextCaptureAction } from '../askFocusedGuidance';
import { askCaptureRequest } from '../support/capture';
import {
  dashboardSectionRepresentativeActions,
  projectHomeActionDashboardSections,
} from '../../homeActionDashboardProjection';
import { collectionDescriptor } from '../support/collectionDescriptor';

function homeActionEmptyCopy(reason: HomeActionEmptyStateReason | null): { title: string; body: string; tone: 'DEFAULT' | 'POSITIVE' | 'CAUTION' } {
  switch (reason) {
    case 'DATA_UNAVAILABLE': return { title: 'Home Actions could not confirm what needs attention', body: 'Some of your home information could not be read just now, so this is not an all-clear. Try again shortly.', tone: 'CAUTION' };
    case 'RECOMMENDATIONS_PAUSED': return { title: 'Personalized Home Actions are paused', body: 'Suggestions are off while personalization is paused. Your home records are still here.', tone: 'DEFAULT' };
    case 'SOURCE_EVALUATION_PENDING': return { title: 'Still checking your home', body: 'Nothing is ready to suggest yet. Check back shortly.', tone: 'DEFAULT' };
    case 'MISSING_FACTS': return { title: 'A few home details are needed first', body: 'Some basic facts about the home are missing. Add the next detail below and Cozy will check again.', tone: 'CAUTION' };
    case 'NO_ACCEPTED_WORK': return { title: 'Nothing to do right now', body: 'Cozy has nothing to suggest and no work is under way. That does not guarantee the home needs nothing.', tone: 'DEFAULT' };
    case 'ALL_CAUGHT_UP': return { title: 'You’re all caught up', body: 'Nothing needs you right now. That is based on what is recorded, not a guarantee that nothing is wrong.', tone: 'POSITIVE' };
    default: return { title: 'Nothing to suggest right now', body: 'That is based on what is recorded, not proof that the home needs nothing.', tone: 'DEFAULT' };
  }
}

// FRD ASK_COZY_CROSS_DOMAIN_INTERACTION_ROLLOUT_FRD.md §14.2 ATT-104 / T03
// fix (docs/architecture/ASK_COZY_PHASE5_ATTENTION_ACCEPTANCE_VERIFICATION.md):
// no operation in the 77-operation registry supported an all-property
// attention view at all -- every attention operation is requiresProperty:
// true, and no all-property/portfolio concept existed anywhere in the ask
// services directory. Rather than changing HOME_ACTIONS's registry
// contract (a `requiresProperty: false` change would ripple through
// routing/execution creation and every other assumption that a Home
// Actions turn always has exactly one property), this keeps the anchor
// property required to invoke the operation at all, and adds an explicit,
// message-detected "all my properties" mode inside the handler itself that
// aggregates every property the homeowner can access -- additive and
// backward compatible; an ordinary single-property ask is unaffected.
const ALL_PROPERTY_ATTENTION_MAX_PROPERTIES = 10;

export function isAllPropertyAttentionRequest(message: string): boolean {
  return /\b(?:all (?:my |our )?(?:propert(?:y|ies)|homes)|across (?:all )?(?:my |our )?(?:propert(?:y|ies)|homes)|every propert(?:y|ies))\b/i.test(message);
}

// Deliberately the SAME owned+household-member access boundary
// property.service.ts's own getUserProperties uses, but without its heavy
// hydration (appliance/health-score/warranty enrichment this attention
// view has no use for) -- the query itself is the access check, so no
// separate per-property recheck is needed.
async function accessiblePropertiesForAllPropertyAttention(userId: string): Promise<{ properties: { id: string; label: string }[]; totalAccessibleCount: number }> {
  const homeownerProfile = await prisma.homeownerProfile.findFirst({ where: { userId }, select: { id: true } });
  const [owned, memberships] = await Promise.all([
    homeownerProfile
      ? prisma.property.findMany({ where: { homeownerProfileId: homeownerProfile.id }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }], select: { id: true, name: true, address: true, city: true, state: true } })
      : Promise.resolve([]),
    prisma.householdMember.findMany({
      where: { userId, ...(homeownerProfile ? { property: { homeownerProfileId: { not: homeownerProfile.id } } } : {}) },
      select: { property: { select: { id: true, name: true, address: true, city: true, state: true } } },
    }),
  ]);
  const all = [...owned, ...memberships.map((membership) => membership.property)];
  return {
    properties: all.slice(0, ALL_PROPERTY_ATTENTION_MAX_PROPERTIES).map((property) => ({ id: property.id, label: propertyLabel(property) })),
    totalAccessibleCount: all.length,
  };
}

// ATT-104: "All-property mode must label property on every item and cannot
// merge records across properties." Each property's feed is computed via
// its OWN full governed getHomeActionFeed call (the same canonical
// pipeline the single-property view uses) and kept in its own GROUPED_LIST
// section -- never re-ranked, re-deduplicated, or combined with another
// property's items. Every item's href comes directly from that property's
// own primaryCta, already scoped to its originating propertyId by
// construction (confirmed true for the single-property view below), so no
// cross-property action retargeting is possible. Returns null when there's
// nothing distinct to aggregate (0 or 1 accessible property), letting the
// caller fall through to the ordinary single-property read.
// T03 fix (ATT-104 "labels property on every item"): every item below --
// including the unavailable/empty/degraded placeholders, not just real
// actions -- gets the property's own label as the FIRST entry of its own
// meta array, not only as the section's title. A section title is lost the
// moment an item is read or displayed independent of its GROUPED_LIST
// wrapper (a flattened list, a screen reader landing directly on a result);
// each item now carries its own property attribution regardless.
// T08 fix (all-property mode): the single-property path's
// diagnostics.unavailableProducers disclosure never got reached here
// because allPropertyHomeActionsResult is an early return, before that code
// runs. Each property's own feed.diagnostics.unavailableProducers is now
// read directly (same field, same formatUnavailableHomeActionProducers
// helper T08 already built) and surfaced as an explicit CAUTION item, so a
// property whose feed call SUCCEEDS but has a degraded producer no longer
// renders as indistinguishable from a fully healthy one.
// Extracted as a pure function (feed already fetched, no I/O) so this logic
// is directly unit-testable without DB mocking, same convention as
// mergeEvidence/isCapitalTimelineAnalysisStale/formatUnavailableHomeActionProducers.
export function buildAllPropertyHomeActionSection(
  property: { id: string; label: string },
  feed: Awaited<ReturnType<typeof getHomeActionFeed>> | null,
) {
  if (!feed) {
    return {
      id: `property-${property.id}`, title: property.label, count: 1,
      items: [{ id: `property-${property.id}-unavailable`, title: "This property's actions are temporarily unavailable", description: 'Ask about this property individually to try again.', meta: [property.label], status: 'UNAVAILABLE', href: null }],
    };
  }
  const degradedItems = feed.diagnostics.unavailableProducers.length ? [{
    id: `property-${property.id}-degraded`,
    title: 'Some information for this property is temporarily limited',
    description: `${formatUnavailableHomeActionProducers(feed.diagnostics.unavailableProducers)} could not be checked for this property right now. The items below still reflect every other source.`,
    meta: [property.label],
    status: 'CAUTION',
    href: null,
  }] : [];
  if (!feed.actions.length) {
    return {
      id: `property-${property.id}`, title: property.label, count: 1 + degradedItems.length,
      items: [...degradedItems, { id: `property-${property.id}-empty`, title: 'Nothing to do right now', description: null, meta: [property.label], status: 'NONE', href: null }],
    };
  }
  return {
    id: `property-${property.id}`, title: property.label, count: feed.actions.length,
    items: [
      ...degradedItems,
      ...feed.actions.slice(0, MAX_RESULT_ITEMS).map((action) => ({
        id: action.id,
        title: action.presentation?.headline ?? action.recommendedAction,
        description: action.presentation?.summary ?? action.whyItMatters,
        meta: [
          property.label,
          action.priority === 'NOW' ? 'Now' : action.priority === 'SOON' ? 'Soon' : action.priority === 'PLAN' ? 'Plan' : 'Consider',
          action.timing.dueAt ? dueText(action.timing.dueAt, (value) => humanDate(value) ?? '') : action.timing.rationale,
          `${action.confidence.label.toLowerCase()} confidence`,
        ].filter((value): value is string => Boolean(value)),
        status: action.state,
        href: null,
      })),
    ],
  };
}

async function allPropertyHomeActionsResult(userId: string, anchorPropertyId: string): Promise<AskOperationResult | null> {
  const { properties, totalAccessibleCount } = await accessiblePropertiesForAllPropertyAttention(userId);
  if (properties.length <= 1) return null;

  const perProperty = await Promise.all(properties.map(async (property) => {
    try {
      return { property, feed: await getHomeActionFeed(property.id, userId) };
    } catch (error) {
      logger.warn({ error, propertyId: property.id }, "[ask-orchestrator] all-property Home Actions: one property's feed failed, excluding it rather than failing the whole read");
      return { property, feed: null };
    }
  }));

  const sections = perProperty.map(({ property, feed }) => buildAllPropertyHomeActionSection(property, feed));
  const fetchedCollectionCount = sections.reduce((sum, section) => sum + Math.max(section.count, section.items.length), 0);

  const totalCount = perProperty.reduce((sum, { feed }) => sum + (feed?.actions.length ?? 0), 0);
  const unavailableCount = perProperty.filter(({ feed }) => !feed).length;
  const degradedCount = perProperty.filter(({ feed }) => feed && feed.diagnostics.unavailableProducers.length > 0).length;
  const truncated = totalAccessibleCount > properties.length;

  return {
    status: unavailableCount > 0 || degradedCount > 0 ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    // Several properties' feeds, never merged: a single-property maintenance follow-up would be ambiguous.
    followUp: null,
    reasonCode: unavailableCount > 0 ? 'HOME_ACTION_ALL_PROPERTY_PARTIAL' : degradedCount > 0 ? 'HOME_ACTION_ALL_PROPERTY_PRODUCER_UNAVAILABLE' : 'HOME_ACTION_ALL_PROPERTY_VIEW',
    contextVersion: createHash('sha256').update(JSON.stringify(perProperty.map(({ property, feed }) => ({ id: property.id, count: feed?.actions.length ?? null, generatedAt: feed?.generatedAt ?? null, unavailableProducers: feed?.diagnostics.unavailableProducers ?? null })))).digest('hex'),
    blocks: [{
      type: 'SUMMARY', id: 'home-actions-all-property-summary',
      title: totalCount > 0 ? `${totalCount} Home Action${totalCount === 1 ? '' : 's'} across ${properties.length} propert${properties.length === 1 ? 'y' : 'ies'}` : `Nothing to do right now across your ${properties.length} homes`,
      body: [
        'Each home is listed separately, most urgent first.',
        unavailableCount ? `${unavailableCount} propert${unavailableCount === 1 ? 'y is' : 'ies are'} temporarily unavailable and excluded above.` : null,
        degradedCount ? `${degradedCount} propert${degradedCount === 1 ? 'y has' : 'ies have'} some information temporarily limited (see the notes in that property's own section).` : null,
        truncated ? `Showing the first ${properties.length} of ${totalAccessibleCount} accessible properties.` : null,
      ].filter(Boolean).join(' '),
      tone: unavailableCount > 0 || degradedCount > 0 ? 'CAUTION' : 'DEFAULT',
      actions: [],
    }, {
      type: 'GROUPED_LIST', filters: [], id: 'home-actions-all-property-list', title: 'By property',
      description: 'Anything you open or do applies only to the home it is listed under.',
      sections,
      collection: collectionDescriptor({ sourceTotal: truncated ? null : fetchedCollectionCount, fetchedCount: fetchedCollectionCount, sections, nextPageAvailable: false }),
      actions: [],
    }, {
      type: 'BOUNDARY', id: 'home-actions-all-property-boundary', title: 'All-property view',
      body: 'This shows each home’s own list together. Nothing is combined or moved between homes.',
      severity: 'INFO', suggestions: [],
    }],
    suggestions: [],
  };
}

// T08 fix, extracted as a pure function for direct unit testing (same
// convention as mergeEvidence/isCapitalTimelineAnalysisStale -- the DB-heavy
// orchestration around it, getHomeActionFeed, is not independently testable
// without a live database).
const HOME_ACTION_PRODUCER_LABELS: Record<string, string> = {
  ENVIRONMENT_REPORT: 'environment and severe-weather insight',
  PERSONALIZATION: 'personalized recommendation',
};

/** A date already gone by is "Was due", never "Due": the day itself still counts as due. */
export function dueText(dueAt: string | Date, formatDate: (value: Date) => string, now = new Date()): string {
  const due = new Date(dueAt);
  // Both days are read where the home is, as the date itself is.
  const timeZone = getAskPropertyTimezone();
  return `${calendarDay(due, calendarAwareTimeZone(due, timeZone)) < calendarDay(now, timeZone) ? 'Was due' : 'Due'} ${formatDate(due)}`;
}

export function formatUnavailableHomeActionProducers(unavailableProducers: readonly string[]): string {
  return unavailableProducers.map((producer) => HOME_ACTION_PRODUCER_LABELS[producer] ?? producer.toLowerCase()).join(' and ');
}

// IW-PRES-014 (FRD v1.82): the shelf-card facts for one Home Action, from the same fields as its meta line. Only a
// "Now" action is coloured; the timing is the due date, else the feed's own timing rationale (no cost is recorded).
export function homeActionShelfFacts(action: {
  priority: string;
  timing: { dueAt?: string | Date | null; rationale?: string | null };
}, formatDate: (value: Date) => string): { tone: 'DEFAULT' | 'CAUTION'; timingLabel: string | null } {
  const raw = action.timing.dueAt ? dueText(action.timing.dueAt, formatDate) : action.timing.rationale?.trim() || null;
  const timingLabel = raw && raw.length > 80 ? `${raw.slice(0, 79).trimEnd()}…` : raw;
  return { tone: action.priority === 'NOW' ? 'CAUTION' : 'DEFAULT', timingLabel };
}

type BuyerPlanContextValue = Awaited<ReturnType<typeof buyerPlanContextProvider.load>>;

// Buyer context is an optional mode switch for HOME_ACTIONS, not a required
// dependency of the homeowner feed. The provider declares a 2s budget, but
// this direct compatibility read historically bypassed the context composer
// that enforces it. Keep the buyer experience when it answers in-budget and
// fall through to canonical Home Actions when it is slow or unavailable.
export async function loadOptionalBuyerPlanContext(
  input: Parameters<typeof buyerPlanContextProvider.load>[0],
  load: (value: Parameters<typeof buyerPlanContextProvider.load>[0]) => Promise<BuyerPlanContextValue> = (value) => buyerPlanContextProvider.load(value),
  timeoutMs = buyerPlanContextProvider.defaultTimeoutMs,
): Promise<BuyerPlanContextValue | null> {
  const controller = new AbortController();
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      load({ ...input, signal: controller.signal }),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => {
          controller.abort(new Error('Buyer Plan context timed out'));
          resolve(null);
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    logger.warn({ err: error, propertyId: input.propertyId }, '[ask-orchestrator] optional Buyer Plan context unavailable for Home Actions');
    return null;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export function homeActionTimingFilters(
  buckets: Record<'NOW' | 'SOON' | 'PLAN' | 'CONSIDER', unknown[]>,
  active: string[] | null,
) {
  const total = buckets.NOW.length + buckets.SOON.length + buckets.PLAN.length + buckets.CONSIDER.length;
  const only = (key: 'NOW' | 'SOON' | 'PLAN' | 'CONSIDER') => Boolean(active && active.length === 1 && active[0] === key);
  return [
    { id: 'all', label: 'All', count: total, message: 'What needs my attention around the home?', active: !active },
    { id: 'now', label: 'Now', count: buckets.NOW.length, message: 'What needs my attention right now?', active: only('NOW') },
    { id: 'soon', label: 'Soon', count: buckets.SOON.length, message: 'What home actions should I handle soon?', active: only('SOON') },
    { id: 'plan', label: 'Plan', count: buckets.PLAN.length, message: 'What should I plan for around the home?', active: only('PLAN') },
    { id: 'consider', label: 'Consider', count: buckets.CONSIDER.length, message: 'What home actions are worth a look to consider?', active: only('CONSIDER') },
  ];
}

// Evidence already recorded on a work item, with a readable label per kind. Newest first, bounded; a failed read just omits the section.
async function loadWorkEvidence(propertyId: string, workItemId: string) {
  const rows = await prisma.operationalWorkEvidence.findMany({
    where: { workItemId, workItem: { propertyId } }, orderBy: { observedAt: 'desc' }, take: 20,
    select: { id: true, evidenceType: true, evidenceEntityId: true, verificationStatus: true, observedAt: true },
  });
  const ids = (type: string) => rows.filter((row) => row.evidenceType === type).map((row) => row.evidenceEntityId);
  const [documents, events] = await Promise.all([
    ids('DOCUMENT').length ? prisma.document.findMany({ where: { id: { in: ids('DOCUMENT') }, propertyId }, select: { id: true, name: true } }) : [],
    ids('HOME_EVENT').length ? prisma.homeEvent.findMany({ where: { id: { in: ids('HOME_EVENT') }, propertyId }, select: { id: true, title: true } }) : [],
  ]);
  const names = new Map<string, string>([...documents.map((d) => [d.id, d.name] as const), ...events.map((e) => [e.id, e.title] as const)]);
  return rows.map((row) => ({
    id: row.id, kind: row.evidenceType, status: row.verificationStatus,
    label: names.get(row.evidenceEntityId) ?? WORK_EVIDENCE_KIND_LABELS[row.evidenceType] ?? 'Evidence',
    observedAt: formatEvidenceDate(row.observedAt),
  }));
}
const formatEvidenceDate = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function homeActionsResult(userId: string, propertyId: string, message: string, focusedActionId?: string | null, sessionId?: string | null): Promise<AskOperationResult> {
  const [access, buyerContextValue] = await Promise.all([
    ensurePropertyAccess(userId, propertyId),
    loadOptionalBuyerPlanContext({
      userId,
      propertyId,
      operationId: 'HOME_ACTIONS',
      signal: new AbortController().signal,
    }),
  ]);
  const buyerResult = buyerContextValue?.status === 'AVAILABLE' && buyerContextValue.data
    ? buildBuyerPlanHomeActionsResult(buyerContextValue.data)
    : null;
  if (buyerResult) return buyerResult;

  if (!focusedActionId && isAllPropertyAttentionRequest(message)) {
    const allPropertyResult = await allPropertyHomeActionsResult(userId, propertyId);
    if (allPropertyResult) return allPropertyResult;
  }

  const [evaluation, feedResult] = await Promise.all([
    evaluateFeatureContext(propertyId, userId, { featureKey: 'HOME_ACTIONS', operationKey: 'VIEW_FEED' }),
    sharedTurnHomeFeed(propertyId, userId, () => getHomeActionFeed(propertyId, userId))
      .then((feed) => ({ feed, failed: false as const }))
      .catch((error) => {
        logger.warn({ err: error, propertyId, userId }, '[ask-orchestrator] Home Action feed unavailable');
        return { feed: null, failed: true as const };
      }),
  ]);
  const activeRequirement = evaluation.requirements[0];
  const canImproveContext = access.role !== HouseholdRole.VIEWER;
  const captureSupported = activeRequirement
    && canImproveContext
    && activeRequirement.capture.actionKey !== 'PERMISSION_REQUIRED'
    && activeRequirement.capture.inputSchema.type !== 'RELATIONAL_SELECT_CREATE';
  const captureRequests: AskCaptureRequest[] = captureSupported ? [{
    requirementId: activeRequirement.requirementId,
    captureKey: activeRequirement.capture.captureKey,
    classification: activeRequirement.classification,
    state: activeRequirement.state,
    title: activeRequirement.capture.title,
    question: activeRequirement.capture.question,
    helpText: activeRequirement.capture.helpText ?? null,
    inputSchema: activeRequirement.capture.inputSchema,
    ...(activeRequirement.currentAnswer === undefined ? {} : { currentAnswer: activeRequirement.currentAnswer }),
    allowNotSure: activeRequirement.capture.allowNotSure,
    sensitivity: activeRequirement.capture.sensitivity,
    destinationLabel: 'Saved to this home’s Property Context',
    confirmationText: null,
    expectedContextVersion: evaluation.contextVersion,
  }] : [];

  if (feedResult.failed || !feedResult.feed) {
    return {
      status: 'UNAVAILABLE', reasonCode: 'HOME_ACTION_FEED_UNAVAILABLE', contextVersion: evaluation.contextVersion,
      captureRequests,
      blocks: [{
        type: 'SUMMARY', id: 'home-actions-unavailable', title: 'Home Actions are temporarily unavailable',
        body: 'Ask could not load the final action feed. It will not substitute raw signals, model memory, or an unfiltered recommendation.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  const feed = feedResult.feed;

  if (focusedActionId) {
    const focusedAction = feed.actions.find((action) => action.id === focusedActionId);
    if (!focusedAction && (isHealthGapActionTitle(message) || isActivationContextActionTitle(message))) {
      // A "missing details" action leaves the feed when its last fact is saved. The save re-runs this same turn, so reaching here
      // with that title means the details are now on record; "no longer active" read as an error right after the homeowner answered.
      return {
        status: 'ANSWERED',
        reasonCode: 'HOME_ACTION_GAP_FILLED',
        contextVersion: evaluation.contextVersion,
        blocks: [{
          type: 'SUMMARY',
          id: 'focused-home-action-gap-filled',
          title: 'Thanks — those details are saved',
          body: isActivationContextActionTitle(message)
            ? 'This action is complete, so it no longer appears in your Home Actions. Ask will use what you entered in the guidance it gives you.'
            : 'This action is complete, so it no longer appears in your Home Actions. Your Home Record and health score now use what you entered.',
          tone: 'POSITIVE',
          actions: [],
        }],
        suggestions: [],
      };
    }
    if (!focusedAction) {
      return {
        status: 'NOT_APPLICABLE',
        reasonCode: 'HOME_ACTION_SUBJECT_NOT_ACTIVE',
        contextVersion: evaluation.contextVersion,
        blocks: [{
          type: 'SUMMARY',
          id: 'focused-home-action-not-active',
          title: 'This Home Action is no longer active',
          body: 'The selected action is no longer present in the current feed. Ask will not substitute another action or use a stale title match.',
          tone: 'DEFAULT',
          actions: [],
        }],
        suggestions: [],
      };
    }
    // Group B health-factor checklist slice (gap audit §17): the checklist needs property
    // year fields the Home Action feed itself doesn't carry. Fetched only for this one case.
    // Group B resolution-center capture slice (gap audit §17): evaluate the action's OWN
    // propertyContextFeature (not the generic HOME_ACTIONS/VIEW_FEED evaluation above) so the
    // capture card asks exactly the fact this specific action needs.
    const [propertyFacts, featureCaptureEvaluation] = await Promise.all([
      isHealthFactorFocusHref(focusedAction.primaryCta.href)
        ? prisma.property.findUnique({
          where: { id: propertyId },
          select: { yearBuilt: true, hvacInstallYear: true, waterHeaterInstallYear: true, roofReplacementYear: true },
        })
        : Promise.resolve(null),
      isPropertyContextCaptureAction(focusedAction) && focusedAction.propertyContextFeature
        ? evaluateFeatureContext(propertyId, userId, focusedAction.propertyContextFeature)
        : Promise.resolve(null),
    ]);
    // Health-insight data gap (FRD v1.172): when the action carries no feature of its own, derive one from the
    // insight's factor and ask for the first fact still unknown. One fact per turn; after it is saved, the
    // capture-submit path re-derives this same card, which asks for the next one.
    const derivedCapture = !featureCaptureEvaluation && access.role !== HouseholdRole.VIEWER
      ? await deriveHealthGapCapture(focusedAction, (feature) => evaluateFeatureContext(propertyId, userId, feature))
      : null;
    const captureEvaluation = featureCaptureEvaluation ?? derivedCapture?.evaluation ?? null;
    // Activation "Review and correct" action: up to four starting facts, asked one per turn (support/activationContextCapture.ts).
    const activationCapture = !featureCaptureEvaluation && !derivedCapture && access.role !== HouseholdRole.VIEWER && isActivationContextAction(focusedAction)
      ? await deriveActivationContextCapture(propertyId, (feature) => evaluateFeatureContext(propertyId, userId, feature), sessionId ? await dismissedActivationRequirements(sessionId) : undefined, userId)
      : null;
    const captureFeature = featureCaptureEvaluation ? (focusedAction.propertyContextFeature ?? null) : activationCapture ? activationCapture.feature : derivedCapture?.feature ?? null;
    const featureCaptureRequirement = captureEvaluation?.requirements[0];
    const featureCaptureSupported = featureCaptureRequirement
      && access.role !== HouseholdRole.VIEWER
      && featureCaptureRequirement.capture.actionKey !== 'PERMISSION_REQUIRED'
      && featureCaptureRequirement.capture.inputSchema.type !== 'RELATIONAL_SELECT_CREATE';
    const baseCaptureRequest = featureCaptureSupported
      ? askCaptureRequest(
        featureCaptureRequirement,
        captureEvaluation!.contextVersion,
        'Saved to this home’s Property Context',
        null,
      )
      : null;
    // A "Not sure" answer is stored as an explicit UNKNOWN observation, which Property Context still evaluates as
    // unknown, so the re-derived card would ask the same question again. A derived data-gap card exists only to fill a
    // missing fact, so it does not offer "Not sure"; leaving the card (or the page link) is how a homeowner declines.
    const gapProgress = derivedCapture ? healthGapProgress(focusedAction, derivedCapture.factKey) : null;
    const captureRequest = activationCapture ? activationCapture.request : baseCaptureRequest && derivedCapture
      ? {
        ...baseCaptureRequest, allowNotSure: false,
        // Say where the homeowner is in the sequence; after the first question, that the last answer was kept.
        ...(gapProgress ? { helpText: `${gapProgress.position > 1 ? 'Saved. ' : ''}Question ${gapProgress.position} of ${gapProgress.total}.${baseCaptureRequest.helpText ? ` ${baseCaptureRequest.helpText}` : ''}` } : {}),
      }
      : baseCaptureRequest;
    // Appliances insight (FRD v1.172): one appliance at a time through the existing inventory-create workflow. The
    // count only decides the wording ("Add an appliance" vs "Add another appliance"); it uses the producer's own filter.
    const applianceCount = isAppliancesInsight(focusedAction) && access.role !== HouseholdRole.VIEWER
      ? await prisma.inventoryItem.count({ where: { propertyId, category: 'APPLIANCE' } })
      : null;
    const applianceNeedingDetails = applianceCount && applianceCount > 0
      ? await prisma.inventoryItem.findFirst({
        where: { propertyId, category: 'APPLIANCE', purchasedOn: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true },
      })
      : null;
    // Policy-fact conflict (FRD v1.171): read the live conflict for this exact term, the same detection the producer uses,
    // so the answer shows the current pending-vs-confirmed values and never a stale snapshot.
    const conflictTermId = policyConflictTermIdFromLineage(focusedAction.lineageId);
    const policyConflict = conflictTermId
      ? (await getConflictedInsurancePolicyTerms(propertyId, prisma)).find((term) => term.termId === conflictTermId) ?? null
      : null;
    const workEvidence = focusedAction.workItem && focusedAction.presentation?.variant === 'ACCEPTED_WORK'
      ? await loadWorkEvidence(propertyId, focusedAction.workItem.id).catch(() => undefined)
      : undefined;
    return buildFocusedHomeActionGuidance(focusedAction, evaluation.contextVersion, propertyFacts ?? undefined, captureRequest, { canContribute: access.role !== HouseholdRole.VIEWER, policyConflict, captureFeature, applianceCount, applianceNeedingDetails, workEvidence });
  }

  const topFocus = /\b(?:what should i do next|next best action|highest priority|top priorit(?:y|ies)|where should i start)\b/i.test(message);
  const priorityFilter = homeActionPriorityFilter(message);
  const suppressedHomeActionIds = await getSuppressedHomeActionIds({
    userId, propertyId, homeActionIds: feed.actions.map((action) => action.id),
  }).catch(() => new Set<string>());
  const visibleFeedActions = feed.actions.filter((action) =>
    !derivePriorityListItemState(action, suppressedHomeActionIds.has(action.id)).suppressed,
  );
  const dashboardSection = /\bneeds? attention now or soon\b/i.test(message)
    ? 'attention'
    : /\bplan ahead\b/i.test(message)
      ? 'planAhead'
      : null;
  // The Home dashboard itself stays compact at three entries per section, but
  // Ask's conversational presentation owns an eight-item disclosure window
  // (the first three cards plus items four through eight behind Show more).
  // Applying the dashboard's default cap here discarded valid lower-ranked
  // actions before the Ask renderer could disclose them, most visibly weather
  // preparation when three other actions ranked ahead of it.
  // "Now or soon" is the same actions the Now and Soon filters count, so every surface states one number.
  const dashboardSections = dashboardSection === 'planAhead'
    ? projectHomeActionDashboardSections(visibleFeedActions, MAX_RESULT_ITEMS)
    : null;
  const matchingActions = dashboardSections
    ? dashboardSectionRepresentativeActions(visibleFeedActions, dashboardSections.planAhead)
    : dashboardSection === 'attention'
    ? visibleFeedActions.filter((action) => action.priority === 'NOW' || action.priority === 'SOON')
    : (priorityFilter
      ? visibleFeedActions.filter((action) => priorityFilter.includes(action.priority))
      : visibleFeedActions);
  const visibleBuckets = {
    NOW: visibleFeedActions.filter((action) => action.priority === 'NOW'),
    SOON: visibleFeedActions.filter((action) => action.priority === 'SOON'),
    PLAN: visibleFeedActions.filter((action) => action.priority === 'PLAN'),
    CONSIDER: visibleFeedActions.filter((action) => action.priority === 'CONSIDER'),
  };
  // The unfiltered list holds everything, however far off. What it leads with is the number Home and Explore show: now or soon.
  const urgentCount = visibleBuckets.NOW.length + visibleBuckets.SOON.length;
  const canWait = !dashboardSection && !priorityFilter ? matchingActions.length - urgentCount : 0;
  const urgentLead = urgentCount > 0 && canWait > 0 ? `${urgentCount} Home ${urgentCount === 1 ? 'Action needs' : 'Actions need'} attention now or soon` : null;
  const selectedActions = matchingActions.slice(0, topFocus ? 5 : MAX_RESULT_ITEMS);
  const empty = feed.actions.length === 0
    ? homeActionEmptyCopy(feed.diagnostics.emptyStateReason)
    : visibleFeedActions.length === 0
      ? homeActionEmptyCopy('ALL_CAUGHT_UP')
      : null;
  const filteredEmpty = visibleFeedActions.length > 0 && selectedActions.length === 0;
  const lowConfidence = selectedActions.some((action) => action.confidence.label === 'LOW');
  const permissionLimited = Boolean(activeRequirement && !canImproveContext);
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'home-actions-summary',
    title: empty?.title
      ?? (filteredEmpty
        ? `No ${priorityFilter?.map((value) => value.toLowerCase()).join(' or ')} Home Action is currently surfaced`
        : selectedActions.length === 1
          ? selectedActions[0].presentation?.headline ?? selectedActions[0].recommendedAction
          : urgentLead ?? `${selectedActions.length} Home Actions are ready to review`),
    body: empty?.body
      ?? (filteredEmpty
        ? `You have ${feed.actions.length} active action${feed.actions.length === 1 ? '' : 's'}, but none match this timing filter.`
        : dashboardSection
          ? dashboardSection === 'attention' ? 'Everything to handle now or soon, most urgent first.' : 'These are the same Plan ahead items shown on your Home dashboard.'
          : `Most urgent first. ${visibleBuckets.NOW.length} need attention now, ${visibleBuckets.SOON.length} are due soon, ${visibleBuckets.PLAN.length} are for planning, and ${visibleBuckets.CONSIDER.length} are optional considerations.`),
    tone: empty?.tone ?? (feed.diagnostics.unavailableProducers.length > 0 || selectedActions.some((action) => action.priority === 'NOW') ? 'CAUTION' : 'DEFAULT'),
    headline: empty?.title
      ?? (filteredEmpty
        ? `No ${priorityFilter?.map((value) => value.toLowerCase()).join(' or ')} Home Action is currently surfaced`
        : selectedActions.length === 1
          ? selectedActions[0].presentation?.headline ?? selectedActions[0].recommendedAction
          : dashboardSection === 'attention'
            ? `${matchingActions.length} ${matchingActions.length === 1 ? 'action needs' : 'actions need'} attention now or soon${matchingActions.length > selectedActions.length ? `; the top ${selectedActions.length} are shown` : ''}.`
            : dashboardSection === 'planAhead'
              ? `${matchingActions.length} ${matchingActions.length === 1 ? 'action is' : 'actions are'} worth planning ahead for.`
              : urgentLead ? `${urgentLead}.`
              : matchingActions.length > selectedActions.length
                ? `${matchingActions.length} Home Actions to review; the top ${selectedActions.length} are shown.`
                : `${matchingActions.length} Home Actions are ready to review.`),
    supportLine: empty?.body
      ?? (filteredEmpty
        ? `${feed.actions.length} active action${feed.actions.length === 1 ? '' : 's'} in the full list.`
        : dashboardSection === 'attention'
          ? 'Start with the top priority below — each step can be reviewed right here in Ask Cozy.'
          : dashboardSection === 'planAhead'
            ? 'Start with the highest-impact planning item below, then work through the rest when you are ready.'
            : urgentLead ? `The other ${canWait} can wait. Most urgent first${matchingActions.length > selectedActions.length ? `; the top ${selectedActions.length} are shown` : ''}.`
            : 'Start with the highest-ranked item; each review stays in Ask Cozy.'),
    chips: selectedActions.length && !dashboardSection ? [
      { label: `${visibleBuckets.NOW.length} now`, tone: visibleBuckets.NOW.length ? 'CRITICAL' : 'DEFAULT' },
      { label: `${visibleBuckets.SOON.length} soon`, tone: visibleBuckets.SOON.length ? 'CAUTION' : 'DEFAULT' },
      { label: `${visibleBuckets.PLAN.length} to plan`, tone: 'DEFAULT' },
      { label: `${visibleBuckets.CONSIDER.length} to consider`, tone: 'DEFAULT' },
    ] : selectedActions.length && dashboardSection === 'attention' ? [
      { label: `${matchingActions.filter((action) => action.priority === 'NOW').length} now`, tone: matchingActions.some((action) => action.priority === 'NOW') ? 'CRITICAL' : 'DEFAULT' },
      { label: `${matchingActions.filter((action) => action.priority === 'SOON').length} soon`, tone: matchingActions.some((action) => action.priority === 'SOON') ? 'CAUTION' : 'DEFAULT' },
    ] : selectedActions.length && dashboardSection === 'planAhead' ? [
      { label: `${matchingActions.filter((action) => action.priority === 'PLAN').length} to plan`, tone: 'DEFAULT' },
      { label: `${matchingActions.filter((action) => action.priority === 'CONSIDER').length} to consider`, tone: 'DEFAULT' },
    ] : undefined,
    actions: [],
  }];

  // T08 fix (docs/architecture/ASK_COZY_PHASE5_ATTENTION_ACCEPTANCE_VERIFICATION.md):
  // a source producer this feed depends on can fail without throwing (the
  // feed itself degrades gracefully and still returns), but nothing here
  // used to disclose that -- feed.diagnostics.personalization.status was
  // tracked internally and never read by this function at all. Disclosed
  // the same way INTELLIGENCE_ENVELOPE_QUERY's page.diagnostics already is:
  // named per producer, never collapsed into a generic "something's wrong."
  // Pushed regardless of whether the feed is otherwise empty, mirroring
  // Envelope's own unconditional-on-diagnostics-presence placement.
  if (feed.diagnostics.unavailableProducers.length > 0) {
    blocks.push({
      type: 'BOUNDARY', id: 'home-actions-producer-unavailable',
      title: 'Some Home Action sources were unavailable',
      body: `${formatUnavailableHomeActionProducers(feed.diagnostics.unavailableProducers)} coverage was unavailable when this feed was generated. The actions below still reflect every other source; this is not a complete "nothing else needs attention" read.`,
      severity: 'INFO', suggestions: ['Ask again to retry'],
    });
  }

  // Phase 9B (FRD §17/§21.2): the versioned, explainable channel view of the
  // full governed feed -- independent of this message's ad hoc timing
  // filter (urgentFocus/soonFocus/etc.), since PRIORITY_LIST is meant to be
  // a stable "what matters now" view, not a query-shaped one. Omitted when
  // the feed itself is empty; the SUMMARY block above already carries the
  // honest empty-state copy, and an empty PRIORITY_LIST block risks reading
  // as "nothing needs attention" rather than "feed has no eligible items".
  if (visibleFeedActions.length) {
    const priorityActions = dashboardSection || priorityFilter ? selectedActions : visibleFeedActions;
    blocks.push({
      type: 'PRIORITY_LIST',
      id: 'home-actions-priority-list',
      title: 'What matters now',
      ...buildPriorityListView({ ...feed, actions: priorityActions }, 'ASK', {
        suppressedHomeActionIds,
        excludeSuppressed: true,
        includeControls: access.role !== HouseholdRole.VIEWER,
        timeZone: getAskPropertyTimezone(),
      }),
      // Counts come from the whole visible governed feed (Consider included), never from the cards shown.
      ...(dashboardSection ? {} : { filters: homeActionTimingFilters(visibleBuckets, priorityFilter) }),
    });
  }

  if (selectedActions.length) {
    const priorities = ['NOW', 'SOON', 'PLAN', 'CONSIDER'] as const;
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'home-actions-list', title: 'Prioritized actions',
      // IW-PRES-014 / IW-PRES-022: Home Actions render as shelves (FRD v1.82); the cards are read-only.
      presentation: { pattern: 'SHELVES' },
      description: 'Most urgent first.',
      sections: priorities.map((priority) => {
        const actions = selectedActions.filter((action) => action.priority === priority);
        return {
          id: priority.toLowerCase(), title: priority === 'NOW' ? 'Now' : priority === 'SOON' ? 'Soon' : priority === 'PLAN' ? 'Plan' : 'Consider', count: actions.length,
          items: actions.map((action) => ({
            id: action.id,
            title: action.presentation?.headline ?? action.recommendedAction,
            description: action.presentation?.summary ?? action.whyItMatters,
            meta: [
              action.presentation?.eyebrow,
              action.timing.dueAt ? dueText(action.timing.dueAt, (value) => humanDate(value) ?? '') : action.timing.rationale,
              `${action.confidence.label.toLowerCase()} confidence`,
              action.source.kind.toLowerCase().replace(/_/g, ' '),
              action.workItem ? `Work ${action.workItem.state.toLowerCase().replace(/_/g, ' ')}` : null,
            ].filter((value): value is string => Boolean(value)),
            status: action.state,
            href: null,
            ...homeActionShelfFacts(action, (value) => humanDate(value) ?? ''),
          })),
        };
      }).filter((section) => section.count > 0),
      collection: collectionDescriptor({ sourceTotal: matchingActions.length, fetchedCount: matchingActions.length, sections: priorities.map((priority) => ({ items: selectedActions.filter((action) => action.priority === priority) })).filter((section) => section.items.length > 0), nextPageAvailable: false }),
      actions: [],
    });

    const evidenceById = new Map<string, { label: string; source: string | null; observedAt: string | null }>();
    for (const action of selectedActions) {
      for (const evidence of action.evidence) {
        if (!evidenceById.has(evidence.id)) evidenceById.set(evidence.id, { label: evidence.label, source: evidence.source, observedAt: evidence.observedAt });
        if (evidenceById.size >= 30) break;
      }
      if (evidenceById.size >= 30) break;
    }
    blocks.push({ type: 'EVIDENCE', id: 'home-actions-evidence', title: 'Evidence used by these actions', items: [...evidenceById.values()] });
    blocks.push({
      type: 'BOUNDARY', id: 'home-actions-boundary', title: 'Review before acting',
      body: 'Ask Cozy surfaces prioritized recommendations for your home. Any booking, purchase, scheduling, or record change happens only after you review and confirm it.',
      severity: 'INFO', suggestions: [],
    });
  }

  const producersUnavailable = feed.diagnostics.unavailableProducers.length > 0;
  const limited = captureRequests.length > 0 || permissionLimited || lowConfidence || producersUnavailable || feed.diagnostics.emptyStateReason === 'DATA_UNAVAILABLE' || feed.diagnostics.emptyStateReason === 'MISSING_FACTS';
  return {
    status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length
      ? 'HOME_ACTION_CONTEXT_OPTIONAL'
      : permissionLimited
        ? 'HOME_ACTION_CONTEXT_WRITE_PERMISSION_REQUIRED'
        : lowConfidence
          ? 'HOME_ACTION_LOW_CONFIDENCE'
          : producersUnavailable
            ? 'HOME_ACTION_PRODUCER_UNAVAILABLE'
            : feed.diagnostics.emptyStateReason ? `HOME_ACTION_${feed.diagnostics.emptyStateReason}` : undefined,
    contextVersion: evaluation.contextVersion,
    captureRequests,
    blocks,
    // Offered only when the canonical feed (not just the capped cards) has actionable maintenance.
    followUp: resolveHomeActionsFollowUp({ feedActions: visibleFeedActions, displayedActions: selectedActions }),
    suggestions: [],
  };
}

registerCapabilityHandler('home-actions.feed', async (envelope) => homeActionsResult(
  envelope.userId,
  envelope.propertyId!,
  envelope.message,
  envelope.launchContext?.entityType === 'HOME_ACTION'
    ? envelope.launchContext.actionId ?? envelope.launchContext.entityId
    : null,
  envelope.sessionId,
));
