import { HouseholdRole } from '@prisma/client';
import { sourceRef, withSources } from '../composition/sourceAuthorization';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { WARRANTY_CLAIM_QUESTION } from '../support/warrantyClaimQuestion';
import { getConflictedWarrantyGroups } from '../../coverageConflict.service';
import { evaluateCoverageRecord } from '../../coverage/contextPolicy';
import { humanDate } from '../askFormatting';
import { ensurePropertyAccess, HOME_DEADLINE_DEFAULT_LEAD_DAYS, readablePropertyValue } from '../askHandlerSupport';
import { warrantyContextVersion } from '../suggestedActions/domainVersions';
import { DEFAULT_CANDIDATE_SIGNALS, DEFAULT_CANDIDATE_TRAITS, type SuggestedNextActionCandidate } from '../suggestedActions/suggestedNextActionCandidate';
import { WARRANTY_ADD_MESSAGE, warrantyEditItemActions } from '../handlers/homeRecordWrites.handler';
import { MAX_RESULT_ITEMS, type AskViewState } from '../support/executionState';
import { randomUUID } from 'node:crypto';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { loadAskViewState } from './maintenance.handler';
import { containsFilterContinuation } from '../askFollowUpContext';
import { isOrderingId, orderingChips, orderingFromWords, withOrdering, type OrderingOption } from '../support/collectionOrdering';
import { resolvePropertyPlanApplicabilityForItem } from '../../warrantyApplicability.service';
import { parseRecallWarrantyAsk, recallsWithWarrantyResult, type LinkedWarrantyStatus } from './recallsWithWarranty';
import { warrantyName } from '../support/warrantyName';

// Warranties capability slice, W-1 (FRD v1.124; ACUI Warranties certification). A deterministic record read: what the Home Record
// says about this home's warranties. It reads the same property-scoped rows the Warranties route does
// (GET /properties/:propertyId/warranties, propertyAuthMiddleware, so any household member including a viewer) and derives each
// warranty's status exactly as the Warranties page does: the governed `evaluateCoverageRecord` for a start date in the future or dates
// that need review, then calendar days to expiry with the page's own 60-day window. Ask never decides whether anything is covered,
// never files a claim and never reads a policy number or cost: it reports recorded fields and says so. Coverage text is shown as
// recorded. Corrections and evidence keep their existing owner-authorised controls; this handler only declares them.

/** The Warranties page's own "expiring" window (EXPIRING_SOON_DAYS). COVERAGE_GAPS uses a separate 90-day risk-review horizon. */
export const WARRANTY_EXPIRING_DAYS = 60;

export type WarrantyStatusKey = 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'STARTS_LATER' | 'NEEDS_REVIEW';
const STATUS_ORDER: readonly WarrantyStatusKey[] = ['EXPIRING', 'NEEDS_REVIEW', 'ACTIVE', 'STARTS_LATER', 'EXPIRED'];

export type WarrantyRecord = {
  id: string;
  propertyId: string | null;
  providerName: string;
  category: string;
  coverageDetails: string | null;
  startDate: Date;
  expiryDate: Date;
  updatedAt: Date;
  inventoryItem?: { name: string } | null;
  documents?: ReadonlyArray<unknown>;
};

const utcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
/** Whole calendar days from `now` to `expiry` (negative once expired), the page's differenceInCalendarDays. */
export function warrantyDaysRemaining(expiry: Date, now: Date): number {
  return Math.round((utcDay(expiry) - utcDay(now)) / 86_400_000);
}

export function warrantyStatus(record: WarrantyRecord, propertyId: string, now: Date): { key: WarrantyStatusKey; daysRemaining: number | null } {
  const applicability = evaluateCoverageRecord(record, propertyId, now);
  if (applicability.lifecycle === 'FUTURE') return { key: 'STARTS_LATER', daysRemaining: null };
  if (applicability.status === 'UNKNOWN') return { key: 'NEEDS_REVIEW', daysRemaining: null };
  const daysRemaining = warrantyDaysRemaining(record.expiryDate, now);
  if (daysRemaining < 0) return { key: 'EXPIRED', daysRemaining };
  if (daysRemaining <= WARRANTY_EXPIRING_DAYS) return { key: 'EXPIRING', daysRemaining };
  return { key: 'ACTIVE', daysRemaining };
}

const CATEGORY_TERMS: ReadonlyArray<{ category: string; label: string; test: RegExp }> = [
  { category: 'HVAC', label: 'HVAC', test: /\b(?:hvac|heating|cooling|furnace|air[- ]conditioner|heat pump|boiler)\b/i },
  { category: 'ROOFING', label: 'roofing', test: /\broof(?:ing)?\b/i },
  { category: 'PLUMBING', label: 'plumbing', test: /\bplumbing\b/i },
  { category: 'ELECTRICAL', label: 'electrical', test: /\belectric(?:al)?\b/i },
  { category: 'STRUCTURAL', label: 'structural', test: /\b(?:structural|foundation)\b/i },
  { category: 'APPLIANCE', label: 'appliance', test: /\bappliances?\b/i },
  { category: 'HOME_WARRANTY_PLAN', label: 'home warranty plan', test: /\bhome warranty plan\b/i },
  { category: 'OTHER', label: 'other', test: /\bother warranties\b/i },
];
// A named item is matched against the linked inventory item, the provider and the recorded coverage text only, never guessed.
const ITEM_TERMS: ReadonlyArray<{ label: string; test: RegExp; terms: readonly string[] }> = [
  { label: 'water heater', test: /\bwater heater\b/i, terms: ['water heater'] },
  { label: 'refrigerator', test: /\b(?:refrigerator|fridge)\b/i, terms: ['refrigerator', 'fridge'] },
  { label: 'dishwasher', test: /\bdishwasher\b/i, terms: ['dishwasher'] },
  { label: 'washer', test: /\bwasher\b/i, terms: ['washer', 'washing machine'] },
  { label: 'dryer', test: /\bdryer\b/i, terms: ['dryer'] },
  { label: 'oven', test: /\b(?:oven|range|stove)\b/i, terms: ['oven', 'range', 'stove'] },
  { label: 'furnace', test: /\bfurnace\b/i, terms: ['furnace'] },
  { label: 'garage door', test: /\bgarage door\b/i, terms: ['garage door'] },
];

export type WarrantyFocus = { expiring: boolean; expired: boolean; needsReview?: boolean; category: string | null; categoryLabel: string | null; item: { label: string; terms: readonly string[] } | null };

/** What this question asks about, from its own words. Nothing is remembered between questions (refinements are W-2). */
/** FR-PLAN-5: the homeowner also named a recall, which this read has no relation for. */
export const WARRANTY_RECALL_CONDITION = /\brecall(?:s|ed)?\b/i;

export const WARRANTY_NEEDS_REVIEW_REQUEST = /\bneeds? (?:a )?(?:date )?review\b|\bdates? (?:that )?needs? review\b|\b(?:no|without|missing|lacks?|lacking)\s+(?:an?\s+)?(?:expir\w*|end)\s+dates?\b|\bno expir\w*\b/i;

/**
 * WA-24: the provider a lookup names. A recorded provider named in full is that provider; otherwise a capitalised name before
 * "warranty"/"record" ("Find my Choice Home Warranty record") is a provider this home has no warranty from. Category and item words are not providers.
 */
export function warrantyProviderFocus(message: string, providers: readonly string[]): { named: string[]; unmatched: string | null } {
  const text = message.toLowerCase();
  const named = [...new Set(providers.filter((provider) => provider.trim() && text.includes(provider.toLowerCase())))];
  if (named.length) return { named, unmatched: null };
  // Case matters for the name (capitalised words), not for the sentence's first word ("Find my ...").
  // Browser run 2026-12-16: "Show my warranties from Acme" listed every warranty. A name after "from", "by" or "with" names the provider too.
  const fromPhrase = message.match(/\bwarrant(?:y|ies)\s+(?:from|by|with|through)\s+((?:[A-Z][\w&'.-]*\s*){1,4})/)?.[1]?.trim() ?? null;
  if (fromPhrase) {
    const fromWords = fromPhrase.toLowerCase().replace(/\s+(?:home\s+)?warrant(?:y|ies)$/i, '').split(/\s+/).filter(Boolean);
    const fromMatches = providers.filter((provider) => fromWords.every((word) => provider.toLowerCase().split(/[^a-z0-9&'.-]+/).includes(word)));
    return fromMatches.length ? { named: [...new Set(fromMatches)], unmatched: null } : { named: [], unmatched: fromPhrase };
  }
  const phrase = message.replace(/^\s*[A-Z]/, (first) => first.toLowerCase()).match(/\b(?:find|show|open|get|pull up|where is|change|update|edit|correct|fix|delete|remove)\s+(?:me\s+)?(?:my|the|our)\s+((?:[A-Z][\w&'.-]*\s+){0,3}[A-Z][\w&'.-]*)\s+(?:home\s+)?(?:warranty|warranties|record|plan)\b/)?.[1]?.trim() ?? null;
  // "Choice Home Warranty" names the company; its trailing "Home Warranty" is not the home-warranty-plan category.
  const core = phrase?.replace(/\s+(?:home\s+)?warrant(?:y|ies)$/i, '').trim() ?? '';
  if (!core || CATEGORY_TERMS.some((entry) => entry.test.test(core)) || ITEM_TERMS.some((entry) => entry.test.test(core))) return { named: [], unmatched: null };
  const words = core.toLowerCase().split(/\s+/).filter(Boolean);
  const partial = providers.filter((provider) => words.every((word) => provider.toLowerCase().split(/[^a-z0-9&'.-]+/).includes(word)));
  return partial.length ? { named: partial, unmatched: null } : { named: [], unmatched: phrase! };
}

export const WARRANTY_COVERAGE_QUESTION = /\bwhat (?:does|do|will|would)\b.{0,40}\bcover\b|\bwhat(?:['’]s| is) covered\b|\bcoverage (?:details|terms)\b/i;

/** The answer to "what does it cover": the recorded coverage text of each warranty, quoted and never interpreted, or that none is recorded. */
export function warrantyCoverageLead(records: ReadonlyArray<{ providerName: string; coverageDetails?: string | null }>): { title: string; body: string } | null {
  if (!records.length) return null;
  const withText = records.filter((record) => record.coverageDetails?.trim());
  if (records.length === 1) {
    const [record] = records;
    return record.coverageDetails?.trim()
      ? { title: `What the ${record.providerName} warranty covers`, body: `Its recorded coverage reads: “${truncate(record.coverageDetails.trim(), 300)}”. The contract decides what is covered.` }
      : { title: `The ${record.providerName} coverage isn’t recorded`, body: 'Its coverage details aren’t saved, so I can’t say what it covers. Add them from the plan contract (edit the warranty), or check the contract directly.' };
  }
  return {
    title: withText.length ? `Coverage is recorded for ${withText.length} of ${records.length} warranties` : `Coverage isn’t recorded for any of these ${records.length} warranties`,
    body: withText.length ? 'Each warranty below shows its recorded coverage text; the contract decides what is covered.' : 'Their coverage details aren’t saved, so I can’t say what they cover. Add them from each contract by editing the warranty.',
  };
}

export function warrantyFocus(message: string): WarrantyFocus {
  const category = CATEGORY_TERMS.find((entry) => entry.test.test(message)) ?? null;
  const item = ITEM_TERMS.find((entry) => entry.test.test(message)) ?? null;
  // WA-06/WA-25: "warranties that need review", "warranties with no expiration date": a missing or invalid date is the Needs review status, never active or expired.
  const needsReview = WARRANTY_NEEDS_REVIEW_REQUEST.test(message);
  const expired = !needsReview && /\b(?:already )?(?:expired|lapsed|ran out|run out)\b/i.test(message);
  const isWhenExpiryQuestion = /^\s*when\b/i.test(message) && !/\b(?:soon|next|within|this (?:year|month|week))\b/i.test(message);
  const expiring = !expired && !needsReview && !isWhenExpiryQuestion && /\b(?:expir(?:e|es|ing)|runs? out|running out|ends?|ending)\b/i.test(message);
  return { expiring, expired, needsReview, category: category?.category ?? null, categoryLabel: category?.label ?? null, item: item ? { label: item.label, terms: item.terms } : null };
}

export function warrantyCalmCopy(counts: {
  total: number; shown: number; active: number; expiring: number; expired: number; needsReview: number; startsLater: number; scopeLabel?: string | null;
}): { headline: string; supportLine?: string; chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> } {
  const { total, shown, active, expiring, expired, needsReview, startsLater, scopeLabel } = counts;
  const noun = `${scopeLabel ? `${scopeLabel} ` : ''}${total === 1 ? 'warranty' : 'warranties'}`;
  const parts = [
    active > 0 ? `${active} active` : null,
    expiring > 0 ? `${expiring} expiring within ${WARRANTY_EXPIRING_DAYS} days` : null,
    expired > 0 ? `${expired} expired` : null,
    needsReview > 0 ? `${needsReview} with dates that need review` : null,
    startsLater > 0 ? `${startsLater} starting later` : null,
  ].filter((part): part is string => Boolean(part));
  const headline = `${total} ${noun}: ${parts.join(', ')}.`;
  const chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> = [
    { label: `${total} ${total === 1 ? 'warranty' : 'warranties'}`, tone: 'DEFAULT' },
    ...(active > 0 ? [{ label: `${active} active`, tone: 'DEFAULT' as const }] : []),
    ...(expiring > 0 ? [{ label: `${expiring} ${expiring === 1 ? 'expires' : 'expire'} within ${WARRANTY_EXPIRING_DAYS} days`, tone: 'CAUTION' as const }] : []),
    ...(expired > 0 ? [{ label: `${expired} expired`, tone: 'DEFAULT' as const }] : []),
    ...(needsReview > 0 ? [{ label: `${needsReview} need date review`, tone: 'CAUTION' as const }] : []),
  ];
  return shown < total
    ? { headline, supportLine: `Showing the first ${shown}. Each row reflects the recorded warranty.`, chips }
    : { headline, chips };
}

// W-2 (FRD v1.125): filters as a governed refinement, the same continuity model as Maintenance, Buyer Deadlines and Inventory. A declared
// chip is a fresh authoritative query over every recorded warranty; it keeps the result identity, increments the revision and
// replaces only the dimension it names. Two independent dimensions: a status and a category.
export type WarrantyStatusFilter = 'ALL' | 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'NEEDS_REVIEW';
const STATUS_FILTERS: ReadonlySet<string> = new Set(['ALL', 'ACTIVE', 'EXPIRING', 'EXPIRED', 'NEEDS_REVIEW']);
const CATEGORY_KEYS: ReadonlySet<string> = new Set(CATEGORY_TERMS.map((entry) => entry.category));
// Each declared chip message begins with a phrase askFollowUpContext's FILTER_CONTINUATION_PATTERN accepts (asserted in tests).
const CLEAR_MESSAGE = 'Now show all warranties with no filters';
const CLEAR_PATTERN = /^\s*now show all warranties with no filters\b/i;
const ALL_STATUS_PATTERN = /^\s*now show all warranties\b/i;
const ALL_CATEGORIES_PATTERN = /^\s*now show all warranty categories\b/i;

// Ordering in words (FRD v1.6). The usual order puts what needs attention first, then by the date that matters soonest; the others are global.
export const WARRANTY_DEFAULT_ORDERING = 'ATTENTION';
export const WARRANTY_ORDERINGS: readonly OrderingOption[] = [
  { id: 'ATTENTION', label: 'Needs attention first', message: 'Now show them with what needs attention first', statement: 'by what needs attention first', test: /\bneeds? attention first\b|\bmost urgent first\b|\busual order\b/i },
  { id: 'LATEST_EXPIRY', label: 'Latest expiry first', message: 'Now show them with the latest expiry first', statement: 'by latest expiry first', test: /\blatest expir|\blongest (?:coverage|remaining)\b|\bexpir\w* last\b/i },
  { id: 'NEWEST', label: 'Newest first', message: 'Now show them newest first', statement: 'by newest coverage first', test: /\bnewest\b|\bmost recent(?:ly)? (?:started|added)\b/i },
  { id: 'OLDEST', label: 'Oldest first', message: 'Now show them oldest first', statement: 'by oldest coverage first', test: /\boldest\b|\bearliest\b/i },
  { id: 'PROVIDER', label: 'By provider', message: 'Now show them by provider', statement: 'by provider, A to Z', test: /\bby (?:provider|company)\b|\balphabetical|\ba[- ]to[- ]z\b/i },
];
const priorWarrantyOrdering = (prior: AskViewState): string => (isOrderingId(WARRANTY_ORDERINGS, prior.roomScopePhrase) ? prior.roomScopePhrase : WARRANTY_DEFAULT_ORDERING);

export function resolveWarrantyRefinement(message: string, prior: AskViewState | null | undefined): { status: WarrantyStatusFilter; category: string | null; ordering: string } | null {
  if (!prior || !STATUS_FILTERS.has(prior.statusFilter)) return null;
  // Only a declared chip or a typed filter phrase refines a result; an ordinary question is answered on its own.
  if (!containsFilterContinuation(message)) return null;
  const priorCategory = prior.domainScopePhrase && CATEGORY_KEYS.has(prior.domainScopePhrase) ? prior.domainScopePhrase : null;
  if (CLEAR_PATTERN.test(message)) return { status: 'ALL', category: null, ordering: WARRANTY_DEFAULT_ORDERING };
  const status: WarrantyStatusFilter | null = /\bdates that need review\b/i.test(message) ? 'NEEDS_REVIEW'
    : /\bexpired\b/i.test(message) ? 'EXPIRED'
      : /\bexpir(?:e|es|ing)\b/i.test(message) ? 'EXPIRING'
        : /\bactive\b/i.test(message) ? 'ACTIVE'
          : ALL_STATUS_PATTERN.test(message) ? 'ALL' : null;
  const allCategories = ALL_CATEGORIES_PATTERN.test(message);
  const category = allCategories ? null : (CATEGORY_TERMS.find((entry) => entry.test.test(message))?.category ?? null);
  const ordering = orderingFromWords(WARRANTY_ORDERINGS, message);
  if (!status && !category && !allCategories && !ordering) return null;
  return { status: status ?? prior.statusFilter as WarrantyStatusFilter, category: allCategories ? null : category ?? priorCategory, ordering: ordering ?? priorWarrantyOrdering(prior) };
}

export function buildWarrantyViewState(prior: AskViewState | null | undefined, status: WarrantyStatusFilter, category: string | null, ordering: string = WARRANTY_DEFAULT_ORDERING): AskViewState {
  return {
    resultId: prior?.resultId ?? randomUUID(),
    // Warranties reuse the generic fields: the category key rides in domainScopePhrase, the status filter in statusFilter.
    // The chosen order rides in roomScopePhrase, the generic spare scope slot of the view state (null is the usual order).
    domainScopePhrase: category, dateScopePhrase: null, roomScopePhrase: ordering === WARRANTY_DEFAULT_ORDERING ? null : ordering, statusFilter: status, selectedTaskId: null, revision: (prior?.revision ?? 0) + 1,
  };
}

const CATEGORY_WORDS: Record<string, string> = Object.fromEntries(CATEGORY_TERMS.map((entry) => [entry.category, entry.label]));
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The declared chips: only categories this home actually has, "Dates need review" only when some warranty does, and a way back. */
export function warrantyFilterChips(status: WarrantyStatusFilter, category: string | null, present: { categories: readonly string[]; needsReview: boolean }, ordering: string = WARRANTY_DEFAULT_ORDERING) {
  const categories = [...new Set([...present.categories, ...(category ? [category] : [])])];
  const statusChips = [
    { id: 'status-all', label: 'All', message: 'Now show all warranties', active: status === 'ALL' },
    { id: 'status-active', label: 'Active', message: 'Only show active warranties', active: status === 'ACTIVE' },
    { id: 'status-expiring', label: `Expires within ${WARRANTY_EXPIRING_DAYS} days`, message: `Only show warranties expiring within ${WARRANTY_EXPIRING_DAYS} days`, active: status === 'EXPIRING' },
    { id: 'status-expired', label: 'Expired', message: 'Only show expired warranties', active: status === 'EXPIRED' },
    ...(present.needsReview || status === 'NEEDS_REVIEW' ? [{ id: 'status-review', label: 'Dates need review', message: 'Only show warranties with dates that need review', active: status === 'NEEDS_REVIEW' }] : []),
  ];
  const orderChips = orderingChips(WARRANTY_ORDERINGS, ordering);
  const clear = status !== 'ALL' || category || ordering !== WARRANTY_DEFAULT_ORDERING ? [{ id: 'clear-all', label: 'Clear filters', message: CLEAR_MESSAGE, active: false }] : [];
  // A result carries at most sixteen chips: the order and the status always show, and the kinds of coverage give way (the chosen one never does).
  const categoryRoom = Math.max(0, 16 - statusChips.length - orderChips.length - clear.length - 1);
  const categoryChips = categories.map((key) => ({ id: `category-${key.toLowerCase()}`, label: key === 'HVAC' ? 'HVAC' : capitalise(CATEGORY_WORDS[key] ?? key.toLowerCase()), message: `Only show ${CATEGORY_WORDS[key] ?? key.toLowerCase()} warranties`, active: category === key }));
  const shownCategories = [...categoryChips.filter((chip) => chip.active), ...categoryChips.filter((chip) => !chip.active)].slice(0, categoryRoom);
  return [
    ...statusChips,
    ...(categories.length > 1 || category ? [{ id: 'category-all', label: 'All categories', message: 'Now show all warranty categories', active: category === null }, ...categoryChips.filter((chip) => shownCategories.includes(chip))] : []),
    ...orderChips,
    ...clear,
  ];
}

/** The prior view only when the source execution really was a warranty lookup (another domain's view state must never be continued). */
async function loadWarrantyViewState(sourceExecutionId: string | null | undefined, userId: string): Promise<AskViewState | null> {
  if (!sourceExecutionId) return null;
  const source = await prisma.askExecution.findFirst({ where: { id: sourceExecutionId, userId }, select: { operationId: true } });
  return source?.operationId === 'WARRANTY_LOOKUP' ? loadAskViewState(sourceExecutionId, userId) : null;
}

const BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'warranty-boundary', title: 'Recorded information only',
  body: 'This reports the warranty information recorded in your Home Record. It does not determine whether a repair is covered or file a claim.',
  severity: 'INFO', suggestions: [],
};

const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/**
 * The answer for a set of recorded warranties. Pure: the handler reads the rows and the requester's access, this decides what is
 * said. `ownedIds` are the warranties the requester's own homeowner profile added (the only ones the existing correction command
 * accepts); a viewer or a non-owner gets no correction actions and never sees a control that would fail.
 */
function warrantiesFromRecordsInner(input: {
  message: string; propertyId: string; records: readonly WarrantyRecord[]; canWrite: boolean; ownedIds: ReadonlySet<string>; conflictedIds?: ReadonlySet<string>; now?: Date;
  /** The source result's view state, when a declared filter chip continues it (W-2). */
  priorViewState?: AskViewState | null;
}): AskOperationResult {
  const { message, propertyId, records, canWrite, ownedIds, priorViewState } = input;
  const conflictedIds = input.conflictedIds ?? new Set<string>();
  const now = input.now ?? new Date();
  const addAction = { id: 'add-warranty', label: 'Record home warranty plan', interactionType: 'START_WORKFLOW' as const, message: WARRANTY_ADD_MESSAGE, operationId: 'CAPTURE_WARRANTY_CONFIRM', style: 'PRIMARY' as const };

  // FR-PLAN-5: a request that also asks about recalls ("appliances with open recalls and no active warranty") is not a warranty question this read can answer.
  // Answering only the warranty half and calling it the answer is the silent partial interpretation the FRD forbids, so it says what it cannot combine
  // and offers each half, which each route correctly on their own.
  if (WARRANTY_RECALL_CONDITION.test(message) && !containsFilterContinuation(message)) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'WARRANTY_UNAPPLIED_RECALL_CONDITION',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-no-match', title: 'I couldn’t tell which warranty condition you mean with the recalls',
        headline: 'I couldn’t tell which warranty condition you mean.',
        supportLine: 'No list is shown, so nothing here can be mistaken for the combined answer.',
        body: 'Your question mentions recalls as well as warranties, but I couldn’t tell whether you want items with or without an active warranty. I haven’t answered half of it as if it were the whole. Say which, for example “appliances with an open recall and no active warranty”.',
        tone: 'CAUTION', actions: [],
      }, BOUNDARY],
      suggestions: ['Show appliances with an open recall and no active warranty', 'Show appliances with an open recall and an active warranty'],
    };
  }

  if (records.length === 0) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'WARRANTY_NOT_RECORDED',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-empty', title: 'No warranties are recorded for this home yet',
        body: 'An empty record does not mean nothing is covered; it only means no warranty has been added here. Add one to see its dates and coverage in this answer.',
        tone: 'CAUTION', actions: canWrite ? [addAction] : [],
      }, BOUNDARY],
      suggestions: [],
    };
  }

  // A declared chip continues the prior result and changes only the dimension it names; any other question is read on its own words.
  const refinement = resolveWarrantyRefinement(message, priorViewState);
  const focus: WarrantyFocus = refinement
    ? { expiring: false, expired: false, category: refinement.category, categoryLabel: refinement.category ? CATEGORY_WORDS[refinement.category] ?? null : null, item: null }
    : warrantyFocus(message);
  const statusFilter: WarrantyStatusFilter = refinement ? refinement.status : focus.needsReview ? 'NEEDS_REVIEW' : focus.expiring ? 'EXPIRING' : focus.expired ? 'EXPIRED' : 'ALL';
  const enriched = records.map((record) => ({ record, status: warrantyStatus(record, propertyId, now) }));
  let matched = enriched;
  if (focus.category) matched = matched.filter((entry) => entry.record.category === focus.category);
  const provider = !refinement && !focus.item ? warrantyProviderFocus(message, records.map((record) => record.providerName)) : { named: [], unmatched: null };
  if (provider.unmatched) {
    return {
      status: 'ANSWERED', reasonCode: 'WARRANTY_MATCH_NOT_FOUND',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-no-match', title: `No warranty from ${provider.unmatched} is recorded`,
        body: `This home has ${records.length} recorded ${records.length === 1 ? 'warranty' : 'warranties'}, from ${[...new Set(records.map((record) => record.providerName))].join(', ')}. None is from ${provider.unmatched}. That reflects the Home Record only: it does not mean anything is or is not covered.`,
        tone: 'DEFAULT', actions: canWrite ? [addAction] : [],
      }, BOUNDARY],
      suggestions: [],
    };
  }
  if (provider.named.length) matched = matched.filter((entry) => provider.named.includes(entry.record.providerName));
  // Browser run 2026-12-16: "What does my home warranty cover?" listed every warranty. A coverage question about the home warranty is about the plan.
  const coverageQuestion = !refinement && WARRANTY_COVERAGE_QUESTION.test(message);
  if (coverageQuestion && /\bhome warrant(?:y|ies)\b/i.test(message) && !focus.category && matched.some((entry) => entry.record.category === 'HOME_WARRANTY_PLAN')) {
    matched = matched.filter((entry) => entry.record.category === 'HOME_WARRANTY_PLAN');
  }
  if (focus.item) {
    const terms = focus.item.terms;
    matched = matched.filter((entry) => {
      const haystack = [entry.record.inventoryItem?.name, entry.record.providerName, entry.record.coverageDetails].filter(Boolean).join(' ').toLowerCase();
      return terms.some((term) => haystack.includes(term));
    });
  }
  const expiringThisYear = !refinement && focus.expiring && /\bthis\s+year\b/i.test(message);
  if (expiringThisYear) {
    const yearEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    matched = matched.filter((entry) => {
      const expiry = entry.record.expiryDate ? new Date(entry.record.expiryDate) : null;
      return Boolean(expiry && expiry >= now && expiry <= yearEnd);
    });
  } else if (statusFilter !== 'ALL') {
    matched = matched.filter((entry) => entry.status.key === statusFilter);
  }
  // The chips reflect every recorded warranty (never the filtered subset), so a filter can always be widened or cleared.
  const present = { categories: [...new Set(records.map((record) => record.category))], needsReview: enriched.some((entry) => entry.status.key === 'NEEDS_REVIEW') };
  const isCollection = !focus.item;
  // The order: a refinement keeps or changes it; a fresh question may name one ("show my warranties newest first"); otherwise the usual order.
  const ordering = refinement ? refinement.ordering : (orderingFromWords(WARRANTY_ORDERINGS, message) ?? WARRANTY_DEFAULT_ORDERING);
  const viewState = isCollection ? buildWarrantyViewState(priorViewState, statusFilter, focus.category, ordering) : null;
  const chips = viewState ? warrantyFilterChips(statusFilter, focus.category, present, ordering) : [];

  if (matched.length === 0 && refinement) {
    // A filter that matches nothing still continues the result and keeps every chip, so it can be widened or cleared.
    return {
      status: 'ANSWERED', reasonCode: 'WARRANTY_FILTER_NO_MATCH', parameters: { viewState },
      blocks: [{
        type: 'SUMMARY', id: 'warranty-summary', title: 'No recorded warranties match these filters', headline: 'No warranties match these filters.',
        supportLine: `This home has ${records.length} recorded ${records.length === 1 ? 'warranty' : 'warranties'}. Widen or clear a filter to see them.`,
        body: `This home has ${records.length} recorded ${records.length === 1 ? 'warranty' : 'warranties'}, but none match the selected filters.`, tone: 'DEFAULT', actions: [],
      }, {
        type: 'GROUPED_LIST', filters: chips, id: 'warranty-results', title: 'Recorded warranties',
        sections: [{ id: 'warranties', title: 'Recorded warranties', count: 0, items: [] }],
        actions: [...(canWrite ? [addAction] : [])],
      }, BOUNDARY],
      suggestions: [],
    };
  }

  const activePlan = enriched.find((entry) => entry.record.category === 'HOME_WARRANTY_PLAN' && (entry.status.key === 'ACTIVE' || entry.status.key === 'EXPIRING')) ?? null;
  const nextExpiry = enriched.filter((entry) => entry.status.key === 'ACTIVE' || entry.status.key === 'EXPIRING').sort((left, right) => left.record.expiryDate.getTime() - right.record.expiryDate.getTime())[0] ?? null;
  if (matched.length === 0) {
    const scope = focus.item?.label ?? (focus.categoryLabel ? `${focus.categoryLabel} warranties${focus.needsReview ? ' with dates that need review' : ''}` : focus.needsReview ? 'warranties with dates that need review (a missing or invalid date)' : expiringThisYear ? `warranties expiring in ${now.getFullYear()}` : focus.expiring ? `warranties expiring within ${WARRANTY_EXPIRING_DAYS} days` : focus.expired ? 'expired warranties' : 'a matching warranty');
    return {
      status: 'ANSWERED', reasonCode: 'WARRANTY_MATCH_NOT_FOUND',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-no-match', title: focus.item ? (activePlan ? `No warranty is linked to your ${focus.item.label}` : `No warranty is recorded for your ${focus.item.label}`) : `No recorded warranty matches ${scope}`,
        body: focus.item && activePlan
          // Browser run 2026-12-16: "Is my furnace under warranty?" said no while an active home warranty plan was recorded.
          ? `Your ${/\bhome warranty\b/i.test(activePlan.record.providerName) ? `${activePlan.record.providerName} plan` : `${activePlan.record.providerName} home warranty plan`} is active until ${humanDate(activePlan.record.expiryDate) ?? 'its end date'}. Home warranty plans often cover major systems and appliances like a ${focus.item.label}, but ${activePlan.record.coverageDetails?.trim() ? `its recorded coverage reads: “${truncate(activePlan.record.coverageDetails.trim(), 200)}”` : 'its coverage details aren’t recorded'}, so check the plan contract before you call for service.`
          : `This home has ${records.length} recorded ${records.length === 1 ? 'warranty' : 'warranties'}, but none match this request.${nextExpiry ? ` The next to expire is ${nextExpiry.record.providerName}, on ${humanDate(nextExpiry.record.expiryDate) ?? 'its end date'}${nextExpiry.status.daysRemaining != null ? ` (in ${nextExpiry.status.daysRemaining} days)` : ''}.` : ''} That reflects the Home Record only: it does not mean anything is or is not covered.`,
        tone: 'DEFAULT', actions: focus.item && activePlan ? [{ id: 'warranty-show-all', label: `Show the ${truncate(activePlan.record.providerName, 40)} plan`, message: `Show my warranties from ${activePlan.record.providerName}`, operationId: 'WARRANTY_LOOKUP', interactionType: 'START_WORKFLOW', style: 'SECONDARY' }] : [],
      }, BOUNDARY],
      suggestions: [],
    };
  }

  const byStatusThenDate = (left: (typeof matched)[number], right: (typeof matched)[number]) => {
    const order = STATUS_ORDER.indexOf(left.status.key) - STATUS_ORDER.indexOf(right.status.key);
    if (order !== 0) return order;
    // Expired rows read most recent first; everything else by the date that matters soonest.
    return left.status.key === 'EXPIRED' ? right.record.expiryDate.getTime() - left.record.expiryDate.getTime() : left.record.expiryDate.getTime() - right.record.expiryDate.getTime();
  };
  const byOrdering: Record<string, (left: (typeof matched)[number], right: (typeof matched)[number]) => number> = {
    LATEST_EXPIRY: (left, right) => right.record.expiryDate.getTime() - left.record.expiryDate.getTime(),
    NEWEST: (left, right) => right.record.startDate.getTime() - left.record.startDate.getTime(),
    OLDEST: (left, right) => left.record.startDate.getTime() - right.record.startDate.getTime(),
    PROVIDER: (left, right) => left.record.providerName.localeCompare(right.record.providerName),
  };
  // A stable tie-break (the usual order) keeps the same order for the same question.
  matched = [...matched].sort((left, right) => (byOrdering[ordering]?.(left, right) || byStatusThenDate(left, right)));
  const count = (key: WarrantyStatusKey) => matched.filter((entry) => entry.status.key === key).length;
  const shown = matched.slice(0, MAX_RESULT_ITEMS);
  const copy = warrantyCalmCopy({
    total: matched.length, shown: shown.length, active: count('ACTIVE'), expiring: count('EXPIRING'), expired: count('EXPIRED'), needsReview: count('NEEDS_REVIEW'), startsLater: count('STARTS_LATER'),
    scopeLabel: focus.item ? focus.item.label : focus.categoryLabel,
  });
  const expiryLine = (entry: (typeof matched)[number]) => {
    const date = humanDate(entry.record.expiryDate) ?? 'date unavailable';
    switch (entry.status.key) {
      case 'EXPIRED': return `Expired ${date}`;
      case 'EXPIRING': return entry.status.daysRemaining === 0 ? `Expires today (${date})` : `Expires ${date} · ${entry.status.daysRemaining} day${entry.status.daysRemaining === 1 ? '' : 's'}`;
      case 'STARTS_LATER': return `Expires ${date}`;
      case 'NEEDS_REVIEW': return 'Coverage dates need review';
      default: return `Expires ${date}`;
    }
  };
  const coverageLead = coverageQuestion ? warrantyCoverageLead(shown.map((entry) => entry.record)) : null;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'warranty-summary', title: coverageLead?.title ?? `${matched.length} recorded ${matched.length === 1 ? 'warranty matches' : 'warranties match'} this request`,
    body: coverageLead ? `${coverageLead.body} ${copy.headline}` : `${copy.headline} ${WARRANTY_EXPIRING_DAYS} days is the window used for expiring soon.`, tone: count('EXPIRING') || count('NEEDS_REVIEW') ? 'CAUTION' : 'DEFAULT',
    ...copy, ...(withOrdering(copy.supportLine, WARRANTY_ORDERINGS, ordering, WARRANTY_DEFAULT_ORDERING) ? { supportLine: withOrdering(copy.supportLine, WARRANTY_ORDERINGS, ordering, WARRANTY_DEFAULT_ORDERING) } : {}), actions: [],
  }, {
    type: 'GROUPED_LIST', filters: chips, id: 'warranty-results', title: 'Recorded warranties',
    sections: [{
      id: 'warranties', title: 'Recorded warranties', count: matched.length,
      items: shown.map((entry) => ({
        id: entry.record.id, title: entry.record.providerName, entityType: 'WARRANTY', href: null,
        // Recorded coverage text, unchanged and never interpreted.
        description: `${conflictedIds.has(entry.record.id) ? `Conflicts with another ${readablePropertyValue(entry.record.category)} warranty. ` : ''}${entry.record.coverageDetails?.trim() ? truncate(entry.record.coverageDetails.trim(), 240) : 'No coverage details recorded.'}`,
        status: entry.status.key,
        meta: [
          readablePropertyValue(entry.record.category),
          `Starts ${humanDate(entry.record.startDate) ?? 'date unavailable'}`,
          expiryLine(entry),
          ...(entry.record.inventoryItem?.name ? [`Linked to ${entry.record.inventoryItem.name}`] : []),
          `${entry.record.documents?.length ?? 0} document${(entry.record.documents?.length ?? 0) === 1 ? '' : 's'}`,
        ],
        actions: warrantyEditItemActions(canWrite, ownedIds.has(entry.record.id), conflictedIds.has(entry.record.id)),
      })),
    }],
    // Presentation Quality 3: the matched warranties are the whole collection for this request; the first MAX_RESULT_ITEMS are shown
    // and no continuation exists, so the list says "Showing X of Y" and offers no Next control.
    collection: collectionDescriptor({ sourceTotal: matched.length, fetchedCount: matched.length, sections: [{ items: shown }], nextPageAvailable: false }),
    actions: [
      ...(canWrite ? [addAction] : []),
    ],
  }, {
    type: 'EVIDENCE', id: 'warranty-evidence', title: 'Record freshness',
    items: shown.slice(0, 15).map((entry) => ({ label: entry.record.providerName, source: 'Home warranties · recorded', observedAt: entry.record.updatedAt.toISOString() })),
  }, BOUNDARY];
  return {
    status: count('NEEDS_REVIEW') ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: count('NEEDS_REVIEW') ? 'WARRANTY_DATES_NEED_REVIEW' : undefined,
    ...(viewState ? { parameters: { viewState } } : {}),
    blocks,
    suggestions: [],
  };
}

/**
 * FR-PLAN-5 (live prompt #61): items with an OPEN recall match, split by whether an active warranty applies. A warranty applies to an item when it is linked by
 * Warranty.inventoryItemId or a whole-home plan is marked COVERED for it; status is the Warranties page's own (`warrantyStatus`), so "active" means the same thing here.
 */
export async function recallsWithWarrantyAnswer(propertyId: string, message: string, canEdit = false): Promise<AskOperationResult | null> {
  const ask = parseRecallWarrantyAsk(message);
  if (!ask) return null;
  const now = new Date();
  const [items, recallMatches, applicability] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { propertyId }, select: { id: true, name: true, category: true, modelNumber: true } }),
    prisma.recallMatch.findMany({ where: { propertyId, inventoryItemId: { not: null }, status: { in: ['OPEN', 'NEEDS_CONFIRMATION'] } }, select: { inventoryItemId: true, status: true } }),
    prisma.warrantyApplicability.findMany({ where: { propertyId, status: 'COVERED', inventoryItemId: { not: null } }, select: { warrantyId: true, inventoryItemId: true } }),
  ]);
  const itemIds = items.map((item) => item.id);
  const planWarrantyIds = [...new Set(applicability.map((row) => row.warrantyId))];
  const warranties = await prisma.warranty.findMany({
    where: { propertyId, OR: [{ inventoryItemId: { in: itemIds } }, ...(planWarrantyIds.length ? [{ id: { in: planWarrantyIds } }] : [])] },
    select: { id: true, propertyId: true, providerName: true, category: true, coverageDetails: true, startDate: true, expiryDate: true, updatedAt: true, inventoryItemId: true },
  });
  const byId = new Map(warranties.map((warranty) => [warranty.id, warranty]));
  const statuses = new Map<string, LinkedWarrantyStatus[]>();
  const add = (itemId: string, warrantyId: string) => {
    const warranty = byId.get(warrantyId);
    if (!warranty) return;
    statuses.set(itemId, [...(statuses.get(itemId) ?? []), warrantyStatus(warranty, propertyId, now).key]);
  };
  for (const warranty of warranties) if (warranty.inventoryItemId) add(warranty.inventoryItemId, warranty.id);
  for (const row of applicability) if (row.inventoryItemId) add(row.inventoryItemId, row.warrantyId);
  const idsWith = (status: string) => new Set(recallMatches.filter((match) => match.status === status && match.inventoryItemId).map((match) => match.inventoryItemId as string));
  return recallsWithWarrantyResult({
    ask, items, canEdit, missingModelItemIds: new Set(items.filter((item) => !item.modelNumber?.trim()).map((item) => item.id)), openRecallItemIds: idsWith('OPEN'), unconfirmedRecallItemIds: idsWith('NEEDS_CONFIRMATION'), warrantyStatusesByItem: statuses,
  }, BOUNDARY);
}

/**
 * "How do I file a claim on my home warranty?" (browser run 2026-12-16) opened an insurance claim draft that would "not submit anything to an insurer".
 * A warranty claim is made with the warranty provider, so the answer names the recorded provider(s) and the steps, and drafts nothing.
 */

function warrantyClaimStepsResult(rows: ReadonlyArray<{ id: string; providerName: string; category: string; expiryDate: Date; startDate: Date; propertyId: string | null; coverageDetails: string | null; updatedAt: Date; inventoryItem?: { name: string } | null }>, message: string, propertyId: string): AskOperationResult {
  const now = new Date();
  const live = rows.filter((row) => { const key = warrantyStatus(row as never, propertyId, now).key; return key === 'ACTIVE' || key === 'EXPIRING'; });
  const plans = live.filter((row) => row.category === 'HOME_WARRANTY_PLAN');
  const relevant = /\bhome warranty\b/i.test(message) && plans.length ? plans : live;
  const providers = [...new Set(relevant.map((row) => row.providerName))];
  const steps = [
    'Contact the provider before any repair: most plans require you to open the claim with them and use their contractor, or the repair may not be covered.',
    'Have your plan or contract number ready, plus the item, its brand and model, and what went wrong and when.',
    'Expect a service call fee set by your contract; the provider decides what is covered.',
    'Keep the claim number and any invoice; you can add them to the item’s Home Record.',
  ];
  return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: providers.length ? 'WARRANTY_CLAIM_STEPS' : 'WARRANTY_CLAIM_NO_ACTIVE_WARRANTY',
    blocks: [{
      type: 'SUMMARY', id: 'warranty-claim-steps',
      title: providers.length ? `File the claim with ${providers.length === 1 ? providers[0] : 'the warranty provider'}` : 'No active warranty is recorded to claim on',
      body: providers.length
        ? `Warranty claims are made with the provider, not through Ask. ${providers.length === 1 ? `${providers[0]} is your active ${relevant[0].category === 'HOME_WARRANTY_PLAN' ? 'home warranty plan' : 'warranty'}${relevant[0].expiryDate ? `, valid until ${humanDate(relevant[0].expiryDate) ?? 'its end date'}` : ''}.` : `Your active warranties are with ${providers.join(', ')}.`}`
        : `This home has ${rows.length} recorded ${rows.length === 1 ? 'warranty' : 'warranties'}, and none is active, so there is no current warranty to claim on. If you have one that isn’t recorded, its provider handles the claim.`,
      bullets: providers.length ? steps.map((body) => ({ body })) : [],
      tone: 'DEFAULT', actions: [],
    }, BOUNDARY],
    suggestions: [],
  };
}

export async function warrantiesResult(userId: string, propertyId: string, message: string, priorViewState?: AskViewState | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (!containsFilterContinuation(message)) {
    const combined = await recallsWithWarrantyAnswer(propertyId, message, access.role !== HouseholdRole.VIEWER);
    if (combined) return combined;
  }
  const canWrite = access.role !== HouseholdRole.VIEWER;
  // The same query the property-scoped Warranties route runs, plus the linked item and document count the answer shows.
  const rows = await prisma.warranty.findMany({
    where: { propertyId },
    orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true, propertyId: true, providerName: true, category: true, coverageDetails: true, startDate: true, expiryDate: true, updatedAt: true,
      inventoryItem: { select: { name: true } }, documents: { select: { id: true } },
    },
  });
  const ownedIds = canWrite
    ? new Set((await prisma.warranty.findMany({ where: { propertyId, homeownerProfile: { userId } }, select: { id: true } })).map((row) => row.id))
    : new Set<string>();
  // Only a writer can act on a conflict, so a viewer's answer costs no extra query.
  const conflictedIds = canWrite ? new Set((await getConflictedWarrantyGroups(propertyId, prisma)).flatMap((group) => group.warranties.map((row) => row.id))) : new Set<string>();
  if (WARRANTY_CLAIM_QUESTION.test(message)) return warrantyClaimStepsResult(rows, message, propertyId);
  const result = warrantiesFromRecords({ message, propertyId, records: rows, canWrite, ownedIds, conflictedIds, priorViewState });
  const reminder = await warrantyListReminderCandidates({ records: rows, shownIds: shownWarrantyIds(result), propertyId, canWrite, conflictedIds });
  return reminder.length ? { ...result, suggestedNextActionCandidates: reminder } : result;
}

/**
 * FR-AUT-1: every recorded warranty contributes to a warranty answer (the counts, the status split and the filter chips reflect all of them, not only the
 * capped rows shown), so all of their ids are declared as sources. More than the contract's bound fails closed.
 */
export function warrantiesFromRecords(input: Parameters<typeof warrantiesFromRecordsInner>[0]): AskOperationResult {
  return withSources(warrantiesFromRecordsInner(input), input.records.map((record) => sourceRef('Warranty', record.id)));
}

// Presentation Quality 4: a warranty question asked about one recorded item (launched from its repair-or-replace answer with the
// item's exact identity) answers for that item only. It never infers coverage: no linked warranty is said plainly, and a missing or
// moved item is said too, instead of silently listing the whole home.
export function itemWarrantyFromRecords(input: {
  item: { id: string; name: string }; propertyId: string; records: readonly WarrantyRecord[]; canWrite: boolean; ownedIds: ReadonlySet<string>; now?: Date;
}): AskOperationResult {
  const { item, propertyId, records, canWrite, ownedIds } = input;
  const repairAction = {
    id: 'warranty-item-repair-replace', label: 'Repair or replace this?', interactionType: 'START_WORKFLOW' as const,
    message: `Should I repair or replace ${item.name}?`, operationId: 'REPLACEMENT_GUIDANCE', entityType: 'INVENTORY_ITEM', entityId: item.id, style: 'SECONDARY' as const,
  };
  if (records.length === 0) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'WARRANTY_NOT_RECORDED_FOR_ITEM',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-item-empty', title: `No warranty is recorded for ${item.name}`,
        body: 'An empty record does not mean it is not covered; it only means no warranty is linked to this item here, so Ask will not assume coverage either way.',
        tone: 'CAUTION', actions: [repairAction],
      }, BOUNDARY],
      suggestions: [],
    };
  }
  const base = warrantiesFromRecords({ message: 'Show my warranties', propertyId, records, canWrite, ownedIds, now: input.now });
  return {
    ...base,
    blocks: base.blocks.map((block, index) => (index === 0 && block.type === 'SUMMARY'
      ? { ...block, title: `${item.name}: ${block.title}`, actions: [...block.actions, repairAction].slice(0, 3) }
      : block)),
  };
}

async function itemWarrantyResult(userId: string, propertyId: string, itemId: string): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId }, select: { id: true, name: true } });
  if (!item) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'WARRANTY_ITEM_NOT_FOUND',
      blocks: [{
        type: 'SUMMARY', id: 'warranty-item-missing', title: 'That item is no longer in your home record',
        body: 'It may have been removed or moved. Nothing was assumed about its coverage.',
        tone: 'CAUTION', actions: [{ id: 'warranty-show-all', label: 'Show my warranties', interactionType: 'START_WORKFLOW', message: 'Show my warranties', operationId: 'WARRANTY_LOOKUP', style: 'SECONDARY' }],
      }, BOUNDARY],
      suggestions: [],
    };
  }
  const canWrite = access.role !== HouseholdRole.VIEWER;
  const applicablePlanIds = (await resolvePropertyPlanApplicabilityForItem(propertyId, item.id))
    .filter((entry) => entry.status === 'COVERED')
    .map((entry) => entry.warrantyId);
  const records = await prisma.warranty.findMany({
    where: {
      propertyId,
      OR: [
        { inventoryItemId: item.id },
        ...(applicablePlanIds.length ? [{ id: { in: applicablePlanIds } }] : []),
      ],
    },
    orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true, propertyId: true, providerName: true, category: true, coverageDetails: true, startDate: true, expiryDate: true, updatedAt: true,
      inventoryItem: { select: { name: true } }, documents: { select: { id: true } },
    },
  });
  const ownedIds = canWrite
    ? new Set((await prisma.warranty.findMany({ where: { propertyId, homeownerProfile: { userId }, id: { in: records.map((row) => row.id) } }, select: { id: true } })).map((row) => row.id))
    : new Set<string>();
  return itemWarrantyFromRecords({ item, propertyId, records, canWrite, ownedIds });
}

registerCapabilityHandler('warranty.lookup', async (envelope) => {
  const launch = envelope.launchContext;
  if (launch?.entityType === 'INVENTORY_ITEM' && launch.entityId) return itemWarrantyResult(envelope.userId, envelope.propertyId!, launch.entityId);
  return warrantiesResult(
    envelope.userId, envelope.propertyId!, envelope.message,
    await loadWarrantyViewState(envelope.launchContext?.sourceExecutionId, envelope.userId),
  );
});

/** The reminder task id the deadline monitor keys on, shared with `confirmHomeDeadlineMonitor` so "already set up" means the same thing. */
export const warrantyReminderActionKey = (warrantyId: string): string => `ask-deadline:WARRANTY:${warrantyId}`;

/** The monitor dates a reminder `HOME_DEADLINE_DEFAULT_LEAD_DAYS` before expiry; offering it is only sensible while that date is still ahead. */
export const warrantyReminderDateIsAhead = (expiryDate: Date, now: Date): boolean => expiryDate.getTime() - HOME_DEADLINE_DEFAULT_LEAD_DAYS * 86_400_000 > now.getTime();

/** True when an active reminder task already exists at the due date the monitor would set for this expiry (so offering it again would only duplicate). */
export function warrantyReminderIsCurrent(
  existing: { status: string; nextDueDate: Date | null } | null | undefined,
  expiryDate: Date,
): boolean {
  const due = new Date(expiryDate.getTime() - HOME_DEADLINE_DEFAULT_LEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  return Boolean(existing && existing.status !== 'CANCELLED' && existing.status !== 'COMPLETED' && existing.nextDueDate?.toISOString().slice(0, 10) === due);
}

/**
 * Typed next-action candidate for "remind me before this warranty expires". Offered only while the reminder date (expiry minus the monitor's default lead) is still ahead, and not
 * when an active reminder already exists for this warranty at the date the monitor would set. The reminder deadline is driven by
 * the expiry date alone, so the corrected-receipt caller passes this only after an expiry-date change. The candidate carries the exact
 * warranty and its version; the monitor operation targets that warranty and never falls back to another.
 */
export async function warrantyExpiryReminderCandidates(
  warranty: { id: string; providerName: string; expiryDate: Date; updatedAt: Date },
  context: { propertyId: string; sourceOperationId: string | null; checkExistingReminder: boolean; now?: Date },
): Promise<SuggestedNextActionCandidate[]> {
  // The warranty is already saved when a receipt calls this, so a failed lookup must cost only the suggestion, never the receipt.
  try {
    const now = context.now ?? new Date();
    if (!(warranty.expiryDate instanceof Date)) return [];
    // The monitor dates the reminder HOME_DEADLINE_DEFAULT_LEAD_DAYS before expiry, so a warranty expiring inside that window would get a reminder dated in the past.
    if (!warrantyReminderDateIsAhead(warranty.expiryDate, now)) return [];
    if (context.checkExistingReminder) {
      const existing = await prisma.propertyMaintenanceTask.findUnique({
        where: { propertyId_actionKey: { propertyId: context.propertyId, actionKey: warrantyReminderActionKey(warranty.id) } },
        select: { status: true, nextDueDate: true },
      });
      if (warrantyReminderIsCurrent(existing, warranty.expiryDate)) return [];
    }
    const provider = warranty.providerName.length > 40 ? `${warranty.providerName.slice(0, 39)}…` : warranty.providerName;
    return [{
      source: 'OPERATION_RESULT' as const,
      sourceOperationId: context.sourceOperationId,
      label: `Remind me before the ${warrantyName(provider)} expires`,
      message: `Remind me before the ${warranty.providerName} warranty expires.`,
      operationId: 'HOME_DEADLINE_MONITOR',
      interactionType: 'MUTATE_RECORD' as const,
      outcomeKey: 'MONITOR_WARRANTY_EXPIRY',
      entityContext: { propertyId: context.propertyId, entityType: 'WARRANTY', entityId: warranty.id, contextVersion: warrantyContextVersion(warranty) },
      tier: 'RELATED' as const,
      requiredFacts: [],
      reasonCodes: ['WARRANTY_EXPIRY_AHEAD'],
      signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, currentResultOwnership: true },
      traits: { ...DEFAULT_CANDIDATE_TRAITS },
    }];
  } catch {
    return [];
  }
}

type ReminderTaskRow = { actionKey: string; status: string; nextDueDate: Date | null };

/**
 * Read-side reminder nomination for the warranty list (Phase 5). The warranty must be on screen in the answer, expiring (started, within
 * `WARRANTY_EXPIRING_DAYS`, and far enough out that the reminder date is still ahead), not in a coverage conflict (the monitor refuses those), and the caller must be able to write. Monitor state is
 * not loaded by the list, so ONE batched lookup over every on-screen expiring warranty (the list is already bounded) decides which already
 * has a current reminder; none of them costs no query. At most one candidate is returned: the soonest-expiring warranty still without a
 * reminder. The entity, version and outcome are the same ones the write-side receipt uses, so the destination and validator are unchanged.
 */
export async function warrantyListReminderCandidates(input: {
  records: readonly WarrantyRecord[];
  shownIds: ReadonlySet<string>;
  propertyId: string;
  canWrite: boolean;
  conflictedIds: ReadonlySet<string>;
  now?: Date;
  loadReminderTasks?: (propertyId: string, actionKeys: readonly string[]) => Promise<readonly ReminderTaskRow[]>;
}): Promise<SuggestedNextActionCandidate[]> {
  if (!input.canWrite) return [];
  const now = input.now ?? new Date();
  const expiring = input.records
    .filter((record) => input.shownIds.has(record.id) && !input.conflictedIds.has(record.id) && warrantyStatus(record, input.propertyId, now).key === 'EXPIRING' && warrantyReminderDateIsAhead(record.expiryDate, now))
    .sort((left, right) => left.expiryDate.getTime() - right.expiryDate.getTime() || left.id.localeCompare(right.id));
  if (!expiring.length) return [];
  try {
    const load = input.loadReminderTasks ?? ((propertyId, actionKeys) => prisma.propertyMaintenanceTask.findMany({
      where: { propertyId, actionKey: { in: [...actionKeys] } }, select: { actionKey: true, status: true, nextDueDate: true },
    }) as Promise<readonly ReminderTaskRow[]>);
    const tasks = new Map((await load(input.propertyId, expiring.map((record) => warrantyReminderActionKey(record.id)))).map((task) => [task.actionKey, task]));
    const pending = expiring.find((record) => !warrantyReminderIsCurrent(tasks.get(warrantyReminderActionKey(record.id)), record.expiryDate));
    if (!pending) return [];
    return await warrantyExpiryReminderCandidates(pending, { propertyId: input.propertyId, sourceOperationId: 'WARRANTY_LOOKUP', checkExistingReminder: false, now });
  } catch {
    // A suggestion never costs the answer: if monitor state cannot be read, nothing is offered rather than a possible duplicate.
    return [];
  }
}

export function shownWarrantyIds(result: AskOperationResult): Set<string> {
  const ids = new Set<string>();
  for (const block of result.blocks) {
    if (block.type !== 'GROUPED_LIST') continue;
    for (const section of block.sections) for (const item of section.items) if (item.entityType === 'WARRANTY') ids.add(item.id);
  }
  return ids;
}
