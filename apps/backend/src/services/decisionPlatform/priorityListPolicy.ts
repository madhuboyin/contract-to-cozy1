// Ask Intelligence FRD §17/§21.2, Phase 9B. Pure, DB-free mapping from the
// existing governed Home Actions feed (homeActions.service.ts) to the
// versioned, explainable, channel-specific PRIORITY_LIST view. This module
// never re-ranks -- FRD §17.1 forbids materializing a second feed, so
// buildPriorityListView only annotates the feed's existing deterministic
// order (rankAndDeduplicateHomeActions' priority-bucket -> score -> id
// tie-break) with a consumer-facing category, comparative reason codes, and
// per-item state flags. Kept pure like homeChangeSummaryMapping.ts so it's
// unit-testable without a database.
//
// Bump PRIORITY_LIST_POLICY_VERSION whenever the category mapping, reason
// -code vocabulary, or truncation behavior below changes. Callers that
// cannot reproduce a requested policy version must fail visibly rather than
// silently reordering (FRD §21.2) -- this module has no notion of "requested
// version" itself; that check belongs to the Ask operation that persists and
// replays a PRIORITY_LIST block.

import type { RankedHomeAction } from '../homeActions.service';
import { calendarAwareTimeZone, calendarDay } from '../ask/askFormatting';

export const PRIORITY_LIST_POLICY_VERSION = 'priority-list-policy-v2' as const;

export const CONSUMER_PRIORITY_CATEGORIES = ['DO_NOW', 'PLAN_SOON', 'WATCH', 'OPTIONAL', 'NO_ACTION'] as const;
export type ConsumerPriorityCategory = typeof CONSUMER_PRIORITY_CATEGORIES[number];

// FRD §17.3 output categories are a distinct, coarser vocabulary from the
// existing HOME_ACTION_PRIORITIES (NOW/SOON/PLAN/CONSIDER) -- this is the
// base mapping before the hard floors below apply.
const BASE_CATEGORY_BY_PRIORITY: Record<RankedHomeAction['priority'], ConsumerPriorityCategory> = {
  NOW: 'DO_NOW',
  SOON: 'PLAN_SOON',
  PLAN: 'WATCH',
  CONSIDER: 'OPTIONAL',
};

/**
 * FRD §17.2 hard floors and §17.3: "Engagement cannot override safety or
 * consent." A SAFETY_EMERGENCY item is always DO_NOW regardless of its
 * underlying priority bucket. A degraded recommendation response
 * (anything but AVAILABLE) never presents as a committed DO_NOW/PLAN_SOON
 * action, since no material action was actually approved for it -- it
 * downgrades to WATCH (or stays at its already-lower category).
 */
export function mapConsumerPriorityCategory(action: RankedHomeAction): ConsumerPriorityCategory {
  if (action.governance.safetyTier === 'SAFETY_EMERGENCY') return 'DO_NOW';
  const base = BASE_CATEGORY_BY_PRIORITY[action.priority];
  if (action.recommendationResponse.status !== 'AVAILABLE') {
    return base === 'DO_NOW' || base === 'PLAN_SOON' ? 'WATCH' : base;
  }
  return base;
}

export const COMPARATIVE_REASON_CODES = [
  'SAFETY_FLOOR',
  'HIGHER_CONSEQUENCE',
  'HIGHER_URGENCY',
  'HIGHER_CONFIDENCE',
  'HIGHER_HOUSEHOLD_RELEVANCE',
  'MORE_ACTIONABLE',
  'FEWER_MISSING_CONTEXT_ITEMS',
  'STABLE_TIE_BREAK',
] as const;
export type ComparativeReasonCode = typeof COMPARATIVE_REASON_CODES[number];

/**
 * FRD §21.2: "comparative reason codes sufficient to explain why each item
 * ranks above the following item." Derived from the same ranking.components
 * the existing free-text explanation already uses (scoreHomeAction), so this
 * never invents a new signal -- only relabels the existing ones as stable
 * codes instead of prose. `next` is the item immediately below in display
 * order, or null for the last visible item.
 */
export function comparativeReasonCodes(
  current: RankedHomeAction,
  next: RankedHomeAction | null,
): ComparativeReasonCode[] {
  if (!next) return [];
  if (current.governance.safetyTier === 'SAFETY_EMERGENCY' && next.governance.safetyTier !== 'SAFETY_EMERGENCY') {
    return ['SAFETY_FLOOR'];
  }
  const a = current.ranking.components;
  const b = next.ranking.components;
  const codes: ComparativeReasonCode[] = [];
  if (a.consequence > b.consequence) codes.push('HIGHER_CONSEQUENCE');
  if (a.urgency > b.urgency) codes.push('HIGHER_URGENCY');
  if (a.confidence > b.confidence) codes.push('HIGHER_CONFIDENCE');
  if (a.householdRelevance > b.householdRelevance) codes.push('HIGHER_HOUSEHOLD_RELEVANCE');
  if (a.actionability > b.actionability) codes.push('MORE_ACTIONABLE');
  if (a.missingContextPenalty < b.missingContextPenalty) codes.push('FEWER_MISSING_CONTEXT_ITEMS');
  return codes.length ? codes : ['STABLE_TIE_BREAK'];
}

export interface PriorityListItemState {
  suppressed: boolean;
  completed: boolean;
  unavailable: boolean;
  stale: boolean;
}

/**
 * The feed itself (filterGroundedHomeActions et al.) already excludes most
 * dismissed/superseded items before this module ever sees them -- these
 * flags cover the residual per-item states FRD §21.2 still requires be
 * disclosed for whatever remains eligible (e.g. an accepted-but-snoozed work
 * item, or a degraded recommendation response).
 *
 * `fatigueSuppressed` is the in-product fatigue/suppression signal (Phase
 * 9B): a user who rated this item "not useful" recently (see
 * homeActionUsefulnessFeedback.service.ts's cooldown window). Per FRD
 * §17.2 ("engagement cannot override safety or consent") this only ever
 * flags the item -- it never removes it from the list or from a DO_NOW
 * category.
 */
export function derivePriorityListItemState(action: RankedHomeAction, fatigueSuppressed = false): PriorityListItemState {
  return {
    suppressed: action.state === 'SNOOZED' || action.state === 'DEFERRED' || action.workItem?.state === 'DEFERRED' || fatigueSuppressed,
    completed: action.state === 'COMPLETED' || action.workItem?.state === 'VERIFIED' || action.workItem?.state === 'CLOSED',
    unavailable: action.recommendationResponse.status !== 'AVAILABLE',
    stale: action.evidence.some((item) => item.freshness === 'STALE'),
  };
}

export interface PriorityListItemView {
  homeActionId: string;
  title: string;
  rawPriority: RankedHomeAction['priority'];
  consumerPriority: ConsumerPriorityCategory;
  comparativeReasonCodes: ComparativeReasonCode[];
  whyThisAppeared: string | null;
  confidenceLabel: 'LOW' | 'MEDIUM' | 'HIGH';
  deadlineAt: string | null;
  dependencyRefs: string[];
  cta: { id: string; label: string; href: string; style: 'PRIMARY' | 'SECONDARY' | 'QUIET' } | null;
  inlineLaunch: { interactionType: 'CONVERSATION_CONTINUE'; operationId: 'HOME_ACTIONS'; message: string; label: string } | null;
  presentation: {
    kind: 'WEATHER' | 'SEASONAL' | 'GENERIC';
    tone: 'EMERGENCY' | 'TIME_BOUND' | 'MAINTENANCE' | 'PLANNING' | 'NEUTRAL';
    variant: NonNullable<RankedHomeAction['presentation']>['variant'];
    eyebrow: string | null;
    summary: string;
    whyItMatters: string;
    recommendedAction: string;
    expectedOutcome: string;
    detailLabel: string;
    timing: { windowStart: string | null; windowEnd: string | null; rationale: string };
    keyFacts: Array<{ label: string; value: string }>;
    source: { label: string; observedAt: string | null; freshness: string } | null;
    controls: Array<{ command: 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE'; label: string }>;
  } | null;
  /** The open maintenance task behind the action, for someone who may mark it done. */
  doneTaskId?: string | null;
  watchState: string | null;
  suppressed: boolean;
  completed: boolean;
  unavailable: boolean;
  stale: boolean;
}

export interface PriorityListView {
  propertyId: string;
  rankingPolicyVersion: string;
  generatedAt: string;
  sourceFreshnessAt: string | null;
  items: PriorityListItemView[];
  truncated: boolean;
}

// FRD §17.2 "per-channel thresholds" -- how many ranked items a given
// surface is registered to display before truncating.
export const PRIORITY_LIST_CHANNEL_DISPLAY_LIMITS = {
  // Every action a filter counts can be reached (FRD v1.669); the client opens the list a few at a time.
  ASK: 50,
  CONCIERGE_HOME: 6,
  // Phase 9C (FRD §18.2/§18.3): external delivery only ever considers the
  // single top-ranked item per evaluation pass -- see
  // homeActionProactiveDelivery.service.ts's "send at most one, break after
  // the first eligible item" design.
  EXTERNAL_PROACTIVE: 1,
} as const;
const PLANNING_TONE_VARIANTS: ReadonlySet<string> = new Set(['COVERAGE_REVIEW', 'FINANCIAL_EXPOSURE', 'SALE_PREPARATION', 'ASSET_LIFECYCLE']);
const PLANNING_ACTION_ID_PREFIXES = ['sell-hold-rent:', 'repair-replace:', 'refinance:', 'capital-timeline:'] as const;

/**
 * The due day as the home's calendar has it, carried as the end of that day in UTC. Clients read this field as a UTC day, so a task due the evening
 * of the 28th at the home (already the 29th in UTC) read a day later here than in the maintenance list. The end of the day, not its start: an action
 * is overdue once its day is over.
 */
export function homeCalendarDeadline(dueAt: string | Date | null | undefined, timeZone: string): string | null {
  if (!dueAt) return null;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;
  return `${calendarDay(due, calendarAwareTimeZone(due, timeZone))}T23:59:59.000Z`;
}

export type PriorityListChannel = keyof typeof PRIORITY_LIST_CHANNEL_DISPLAY_LIMITS;

export function buildPriorityListView(
  feed: { propertyId: string; generatedAt: string; actions: RankedHomeAction[] },
  channel: PriorityListChannel,
  options: { suppressedHomeActionIds?: ReadonlySet<string>; excludeSuppressed?: boolean; includeControls?: boolean; displayLimit?: number; timeZone?: string } = {},
): PriorityListView {
  const displayLimit = options.displayLimit ?? PRIORITY_LIST_CHANNEL_DISPLAY_LIMITS[channel];
  // Suppression is useful in diagnostic/admin projections, but homeowner-facing
  // priority lists must not present a suppressed record as an active recommendation.
  // Filter before applying the channel cap so a hidden row cannot consume a slot.
  const ordered = options.excludeSuppressed
    ? feed.actions.filter((action) => !derivePriorityListItemState(action, options.suppressedHomeActionIds?.has(action.id)).suppressed)
    : feed.actions;
  const visible = ordered.slice(0, displayLimit);

  const items = visible.map((action, index) => {
    const next = ordered[index + 1] ?? null;
    const state = derivePriorityListItemState(action, options.suppressedHomeActionIds?.has(action.id));
    const cta = !state.unavailable && action.primaryCta.href && action.primaryCta.label
      ? { id: action.id, label: action.primaryCta.label, href: action.primaryCta.href, style: 'PRIMARY' as const }
      : null;
    const presentationKind = action.presentation?.variant === 'ENVIRONMENT_PREPARATION' || action.presentation?.variant === 'WEATHER_ALERT'
      ? 'WEATHER' as const
      : action.presentation?.variant === 'SEASONAL_CHECKLIST' || action.presentation?.group?.kind === 'SEASONAL_CHECKLIST'
        ? 'SEASONAL' as const
        : 'GENERIC' as const;
    // Server-owned semantic tone: the client never infers urgency or authority. Red is reserved for
    // safety-emergency weather (critical official incidents); other weather is amber, seasonal upkeep is
    // green, and planning/financial decisions are blue-slate.
    const tone = presentationKind === 'WEATHER'
      ? (action.governance.safetyTier === 'SAFETY_EMERGENCY' ? 'EMERGENCY' as const : 'TIME_BOUND' as const)
      : presentationKind === 'SEASONAL'
        ? 'MAINTENANCE' as const
        : action.presentation && (
          PLANNING_TONE_VARIANTS.has(action.presentation.variant) ||
          PLANNING_ACTION_ID_PREFIXES.some((prefix) => action.id.startsWith(prefix))
        )
          ? 'PLANNING' as const
          : 'NEUTRAL' as const;
    const remindCommand = action.feedbackControls.includes('DEFER')
      ? 'DEFER' as const
      : action.feedbackControls.includes('SNOOZE')
        ? 'SNOOZE' as const
        : null;
    const controls: Array<{ command: 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE'; label: string }> = options.includeControls === false || state.unavailable || state.completed ? [] : [
      ...(action.feedbackControls.includes('ACKNOWLEDGE') ? [{ command: 'ACKNOWLEDGE' as const, label: 'Acknowledge' }] : []),
      ...(remindCommand ? [{ command: remindCommand, label: presentationKind === 'WEATHER' ? 'Remind tomorrow' : 'Remind me later' }] : []),
    ];
    return {
      homeActionId: action.id,
      title: action.presentation?.headline ?? action.recommendedAction,
      rawPriority: action.priority,
      consumerPriority: mapConsumerPriorityCategory(action),
      comparativeReasonCodes: comparativeReasonCodes(action, next),
      whyThisAppeared: action.presentation?.whyNow
        ?? action.presentation?.summary
        ?? action.whyItMatters
        ?? null,
      confidenceLabel: action.confidence.label,
      deadlineAt: homeCalendarDeadline(action.timing.dueAt, options.timeZone ?? 'UTC'),
      dependencyRefs: action.relatedJourneyId ? [action.relatedJourneyId] : [],
      cta,
      presentation: action.presentation ? {
        kind: presentationKind,
        tone,
        variant: action.presentation.variant,
        eyebrow: action.presentation.eyebrow,
        summary: action.presentation.summary,
        whyItMatters: action.whyItMatters,
        recommendedAction: action.recommendedAction,
        expectedOutcome: action.expectedOutcome,
        detailLabel: action.presentation.detailLabel,
        timing: {
          windowStart: action.timing.windowStart,
          windowEnd: action.timing.windowEnd,
          rationale: action.timing.rationale,
        },
        keyFacts: action.presentation.keyFacts.slice(0, 8),
        source: action.evidence[0] ? {
          label: action.evidence[0].source,
          observedAt: action.evidence[0].observedAt ?? null,
          freshness: action.evidence[0].freshness,
        } : null,
        controls,
      } : null,
      inlineLaunch: channel === 'ASK'
        ? {
            interactionType: 'CONVERSATION_CONTINUE' as const,
            operationId: 'HOME_ACTIONS' as const,
            message: `What should I do next for “${(action.presentation?.headline ?? action.recommendedAction).replace(/\.+$/, '')}”?`.slice(0, 300),
            label: presentationKind === 'WEATHER'
              ? 'View preparation steps'
              : presentationKind === 'SEASONAL'
                ? 'Review checklist'
                : action.presentation?.detailLabel ?? 'Review details',
          }
        : null,
      ...(channel === 'ASK' && options.includeControls !== false && !state.unavailable && !state.completed
        && action.workItem && action.source.kind === 'MAINTENANCE' && action.presentation?.variant === 'ACCEPTED_WORK' && action.feedbackControls.includes('COMPLETE')
        ? { doneTaskId: action.source.entityId } : {}),
      watchState: cta ? null : action.recommendationResponse.safeNextAction,
      ...state,
    };
  });

  return {
    propertyId: feed.propertyId,
    rankingPolicyVersion: PRIORITY_LIST_POLICY_VERSION,
    generatedAt: new Date().toISOString(),
    sourceFreshnessAt: feed.generatedAt,
    items,
    truncated: ordered.length > displayLimit,
  };
}
