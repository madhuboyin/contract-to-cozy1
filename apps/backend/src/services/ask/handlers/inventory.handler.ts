import { isItemDateField, isItemDateText, itemDateAnswer, itemDateError, itemDateFromAnswer, itemDatePatch, itemDateText, itemDateWords } from '../support/itemDates';
import { logger } from '../../../lib/logger';
// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { linkedRecordsByEntity } from '../../entityLinkedRecords.service';
import { readItemHistory } from '../../itemHistory.service';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { applyInventoryAttributeFilter, parseInventoryAttributeFilter, unjudgedSentence, type FilterOutcome } from '../support/inventoryAttributeFilter';
import { missingCorrectableFields } from '../support/inventoryMissingFields';
import { listedItems, sourceRef, withSources } from '../composition/sourceAuthorization';
import { isItemDocumentsMessage, itemDocumentsResult } from './inventoryDocumentCommands.handler';
import { inventoryDeleteResult, isInventoryDeleteMessage } from './inventoryDeleteCommands.handler';
import { INVENTORY_DELETE_MESSAGE } from '../support/inventoryDeleteCommand';
import { EACH_ROOM_PATTERN, groupRowsByRoom, WHOLE_HOME_CATEGORIES } from '../support/inventoryRoomGrouping';
import { containsWholeWord } from '../support/wholeWord';
import { findSpecificInventoryAlias } from '../support/inventoryItemAliases';
import { ITEM_DOCUMENTS_MESSAGE } from '../support/roomDetailCommand';
import { HouseholdRole } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { type AskCaptureRequest, type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { isWaterHeaterInventoryName } from '../../repairReplaceEligibility';
import { classifiedApplianceType, formatMajorApplianceType, inferMajorApplianceType, PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX } from '../../majorAppliance.util';
import { InventoryService, ROOM_REQUIRED_CATEGORIES } from '../../inventory.service';
import { type CorrectionOption } from '../askCorrectionFields';
import { humanDate } from '../askFormatting';
import { capitalCategoryDefault } from '../../homeCapitalTimeline.service';
import { PROFILE_ROOF_MESSAGE_PATTERN, profileRoofSummary } from '../support/profileRoof';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { durableFreeTextClarification, ensurePropertyAccess, exactEntityMatch, homeEventEditItemActions, INVENTORY_CATEGORY_VALUES, InventoryCreateInputSchema, InventoryItemCorrectionInputSchema, isValidDateEditInput, MAX_RESULT_ITEMS } from '../askHandlerSupport';
import { INVENTORY_NEW_ROOM_VALUE, roomNameFromType } from '../support/commandInputs';
import { ROOM_TYPE_VALUES } from '../support/capture';
import { basementProfileConflict, roomNameKey } from '../../inventoryRoomRules';
import { captureAbout } from '../support/captureAbout';
import { INVENTORY_ADD_MESSAGE, INVENTORY_ADD_ROLE_NOTE, inventoryAddItemAction, inventoryAddItemHereAction, inventoryAddItemToRoomRowAction, inventoryShowAllAction } from './inventoryAskActions';
import { rowsNamedBy } from '../support/domainHelpers';
import { INVENTORY_VALUE_QUESTION, isIncompleteInventoryRequest, isLifecycleInventoryRequest } from '../askInventoryIntent';
import { type AskViewState } from '../support/executionState';
import { loadAskViewState } from './maintenance.handler';
import { containsFilterContinuation } from '../askFollowUpContext';
import { isOrderingId, orderingChips, orderingFromWords, withOrdering, type OrderingOption } from '../support/collectionOrdering';
import { inventoryItemContextVersion, roomContextVersion } from '../suggestedActions/domainVersions';
import { correctionFieldForOutcome } from '../suggestedActions/suggestedNextActionRegistry';
import { staleSuggestedActionResult } from '../suggestedActions/staleSuggestedActionResult';
import { resolveTypedActionTarget } from '../suggestedActions/typedTarget';
import { DEFAULT_CANDIDATE_SIGNALS, DEFAULT_CANDIDATE_TRAITS, type SuggestedNextActionCandidate } from '../suggestedActions/suggestedNextActionCandidate';
import { diffEditorValues, editorToGroupSchema, readEditorAnswer, type RecordEditorDescriptor, type RecordEditorField } from '../recordEditor/recordEditor.contract';
import { requestedRoomName, roomNameMatches, roomScopeWords, statedRoomPhrase } from '../support/roomScope';

export const inventoryService = new InventoryService();

const INVENTORY_QUERY_STOP_WORDS = new Set([
  'many', 'there', 'are', 'how', 'each', 'every', 'everything', 'anything', 'stuff', 'things', 'give', 'provide', 'number',
  'about', 'appliance', 'appliances', 'details', 'equipment', 'find', 'have', 'home', 'house',
  'incomplete', 'information', 'inventory', 'item', 'items', 'know', 'list', 'missing', 'property', 'record', 'records',
  'room', 'rooms', 'show', 'system', 'systems', 'tell', 'that', 'the', 'this', 'what', 'which', 'with', 'your', 'my',
]);

function inventorySearchTokens(message: string): string[] {
  const normalized = message.toLowerCase().replace(/\bbed\s+room(s?)\b/g, 'bedroom$1').replace(/\bbath\s+room(s?)\b/g, 'bathroom$1');
  return [...new Set(normalized.match(/[a-z0-9]+/g) ?? [])]
    .filter((token) => token.length > 2 && !INVENTORY_QUERY_STOP_WORDS.has(token));
}

/** The search tokens left once the named room's own words are removed ("guest bedroom" is a room, not an item name). */
function roomlessTokens(tokens: readonly string[], roomName: string): string[] {
  // Compared in normalized form, so "cellar" is the Basement's own word (browser re-run 2026-12-15, RI-25).
  const roomWords = new Set(roomScopeWords(roomName));
  return tokens.filter((token) => !roomWords.has(roomScopeWords(token)[0] ?? token));
}

function inventoryItemSearchText(item: Awaited<ReturnType<InventoryService['listItems']>>[number]): string {
  return [
    item.name, item.category, item.assetType, item.brand, item.model, item.manufacturer, item.modelNumber,
    item.room?.name, ...(item.tags ?? []),
  ].filter(Boolean).join(' ').toLowerCase();
}

/** The fields the "missing details" judgement reads; the paged Record inventory reader selects exactly these. */
export type InventoryMissingFactsInput = {
  brand: string | null; manufacturer: string | null; model: string | null; modelNumber: string | null;
  serialNo: string | null; serialNumber: string | null; purchasedOn: Date | null;
  documents: readonly unknown[]; homeRecordLinks?: readonly unknown[]; linkedWarranties?: readonly unknown[]; insurancePolicyId: string | null; coverageEvidenceStatus: string;
};

const CORRECTABLE_FIELD_FACT_LABEL = { brand: 'Brand or manufacturer', model: 'Model', serialNo: 'Serial number', purchasedOn: 'Purchase date' } as const;

/** Legacy documents plus Home Records linked to the item (the desktop item screens show both, F6-3); before 2026-12-15 Ask counted only the legacy ones,
 *  so a manual attached in Ask (SU-55) still read "0 documents". */
export const itemDocumentCount = (item: { documents: readonly unknown[]; homeRecordLinks?: readonly unknown[] }) => item.documents.length + (item.homeRecordLinks?.length ?? 0);

export function inventoryMissingFacts(item: InventoryMissingFactsInput): string[] {
  return [
    ...missingCorrectableFields(item).map((field) => CORRECTABLE_FIELD_FACT_LABEL[field]),
    itemDocumentCount(item) ? null : 'Documents',
    item.linkedWarranties?.length || item.insurancePolicyId || item.coverageEvidenceStatus !== 'UNKNOWN' ? null : 'Coverage evidence',
  ].filter((value): value is string => Boolean(value));
}

export const INVENTORY_MISSING_DETAILS_SUGGESTION = 'Add or update missing details';

const inventoryCount = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The end-of-life horizon used everywhere Ask talks about "nearing end of life": three years out. */
export function inventoryLifecycleHorizon(now = new Date()): Date {
  const horizon = new Date(now);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 3);
  return horizon;
}

/**
 * ACUI I-1 / IW-CALM-001 (FRD v1.121): the calm answer for an inventory list, as one sentence, one optional supporting line and
 * answer chips, from counts only (no model). Every number in the headline and the chips comes from the same records, so they
 * never disagree. "None missing" is said only about the records in this result and only for the facts Ask checks.
 */
// Browser run 2026-12-14 (RI-07, FU-01): a question about one recorded field is answered as that filter, and says so.
export type InventoryFieldFilter = 'NO_SERIAL' | 'WITH_WARRANTY' | 'WITHOUT_WARRANTY';
const INVENTORY_FIELD_FILTER_PHRASE: Record<InventoryFieldFilter, string> = {
  NO_SERIAL: 'no serial number recorded', WITH_WARRANTY: 'a warranty linked', WITHOUT_WARRANTY: 'no warranty linked',
};
const INVENTORY_WITHOUT_WARRANTY_PATTERN = /\b(?:no|without|missing|lack(?:s|ing)?|not under|not covered by|(?:do|does)\s+not\s+have|(?:don|doesn)['’]?t\s+have|have\s+no|has\s+no)\s+(?:a\s+|an\s+|any\s+)?(?:active\s+)?warrant(?:y|ies)\b/i;
const INVENTORY_WITH_WARRANTY_PATTERN = /\b(?:have|has|with|under|covered by)\s+(?:a\s+|an\s+|any\s+)?(?:active\s+)?warrant(?:y|ies)\b/i;
export function inventoryWarrantyFilter(message: string): InventoryFieldFilter | null {
  if (INVENTORY_WITHOUT_WARRANTY_PATTERN.test(message)) return 'WITHOUT_WARRANTY';
  return INVENTORY_WITH_WARRANTY_PATTERN.test(message) ? 'WITH_WARRANTY' : null;
}

export function inventoryCalmCopy(counts: {
  matchCount: number; shownCount: number; missingCount: number; lifecycleCount: number; incompleteFocus: boolean; lifecycleFocus: boolean;
  /** The selected category, in the homeowner's words ("HVAC"), so a filtered headline says what it is about. */
  categoryLabel?: string | null;
  /** Room name when scoped to a single recorded room ("Kitchen"). */
  roomLabel?: string | null;
  /** True when the question asked specifically for whole-home / unassigned items. */
  unassignedFocus?: boolean;
  /** A one-field filter the question named ("no serial number", "a warranty"): the headline states it, not a general missing-details count. */
  fieldFilter?: InventoryFieldFilter | null;
}): { headline: string; supportLine?: string; chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> } {
  const { matchCount, shownCount, missingCount, lifecycleCount, incompleteFocus, lifecycleFocus, categoryLabel, roomLabel, unassignedFocus, fieldFilter } = counts;
  const scope = categoryLabel ? `${categoryLabel} ` : '';
  // A plural category label is already a noun ("6 appliances are"); others qualify "items" ("6 HVAC items are").
  const subjectIsAre = categoryLabel === 'Appliances'
    ? (matchCount === 1 ? 'appliance is' : 'appliances are')
    : `${scope}${matchCount === 1 ? 'item is' : 'items are'}`;
  let headline: string;
  if (fieldFilter) {
    const noun = categoryLabel === 'Appliances' ? (matchCount === 1 ? 'appliance has' : 'appliances have') : `${scope}${matchCount === 1 ? 'item has' : 'items have'}`;
    headline = `${matchCount} ${noun} ${INVENTORY_FIELD_FILTER_PHRASE[fieldFilter]}.`;
  } else if (incompleteFocus) {
    headline = `${matchCount} ${subjectIsAre} missing details.`;
  } else if (lifecycleFocus) {
    headline = `${matchCount} ${subjectIsAre} approaching expected replacement in the next three years.`;
  } else if (roomLabel) {
    headline = `You have ${matchCount} ${matchCount === 1 ? 'item' : 'items'} in your ${roomLabel}.`;
  } else if (unassignedFocus) {
    headline = `You have ${matchCount} whole-home ${matchCount === 1 ? 'system' : 'systems'}.`;
  } else if (categoryLabel === 'Appliances') {
    headline = `You have ${matchCount} ${matchCount === 1 ? 'appliance' : 'appliances'} in your home.`;
  } else {
    headline = `You have ${matchCount} ${scope}${matchCount === 1 ? 'item' : 'items'} in your home.`;
  }
  const chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> = [
    { label: inventoryCount(matchCount, 'item', 'items'), tone: 'DEFAULT' },
    ...(missingCount > 0 ? [{ label: `${missingCount} ${missingCount === 1 ? 'item needs' : 'items need'} details`, tone: 'CAUTION' as const }] : []),
    ...(lifecycleCount > 0 ? [{ label: `${lifecycleCount} near end of life`, tone: 'CAUTION' as const }] : []),
  ];
  return shownCount < matchCount
    ? { headline, supportLine: `Showing the first ${shownCount}. Open any item to see its details.`, chips }
    : incompleteFocus && missingCount > 0
      ? { headline, supportLine: 'Adding purchase dates, models, or receipts helps Cozy track coverage and replacement timing.', chips }
      : { headline, chips };
}

// ACUI I-2 (FRD v1.122): Inventory filters as a governed refinement. Same continuity model as Maintenance and Buyer Deadlines: a
// declared chip is a fresh authoritative query that carries a stable result id and the next revision, so the earlier result is
// superseded rather than stacked. Two independent dimensions, each replaced on its own: a status focus and a category.
export type InventoryStatusFilter = 'ALL' | 'INCOMPLETE' | 'LIFECYCLE';
export type InventoryCategoryFilter = 'HVAC' | 'APPLIANCE' | 'ROOF_EXTERIOR' | 'ELECTRICAL' | 'PLUMBING';
const INVENTORY_STATUS_FILTERS: ReadonlySet<string> = new Set(['ALL', 'INCOMPLETE', 'LIFECYCLE']);
const INVENTORY_CATEGORY_FILTERS: ReadonlySet<string> = new Set(['HVAC', 'APPLIANCE', 'ROOF_EXTERIOR', 'ELECTRICAL', 'PLUMBING']);
const INVENTORY_CATEGORY_LABELS: Record<InventoryCategoryFilter, string> = { HVAC: 'HVAC', APPLIANCE: 'Appliances', ROOF_EXTERIOR: 'Roof and exterior', ELECTRICAL: 'Electrical', PLUMBING: 'Plumbing' };
// Each declared chip message must be recognized here AND begin with a phrase askFollowUpContext's FILTER_CONTINUATION_PATTERN accepts.
const INVENTORY_CLEAR_FILTERS_MESSAGE = 'Now show all inventory items with no filters';
const INVENTORY_CLEAR_PATTERN = /^\s*now show all inventory items with no filters\b/i;
const INVENTORY_ALL_STATUS_PATTERN = /^\s*now show all inventory items\b/i;
const INVENTORY_ALL_CATEGORIES_PATTERN = /^\s*now show all inventory categories\b/i;

function detectInventoryCategory(message: string): InventoryCategoryFilter | null {
  return /\bhvac|furnace|air conditioner|heat pump|boiler\b/i.test(message)
    ? 'HVAC'
    : /\bappliances?\b/i.test(message)
      ? 'APPLIANCE'
      : /\broof\b/i.test(message)
        ? 'ROOF_EXTERIOR'
        // Electrical and plumbing are recorded categories (InventoryItemCategory); "water heater" is deliberately not a plumbing word here because items of that name are filed under several categories.
        : /\b(?:electrical|wiring|breakers?|outlets?|circuit)\b/i.test(message)
          ? 'ELECTRICAL'
          : /\b(?:plumbing|pipes?|faucets?|plumbing fixtures?)\b/i.test(message)
            ? 'PLUMBING'
            : null;
}

function inventoryMatchesCategory(item: Awaited<ReturnType<InventoryService['listItems']>>[number], category: InventoryCategoryFilter): boolean {
  return category === 'HVAC'
    ? item.category === 'HVAC' || /\b(?:hvac|furnace|air conditioner|heat pump|boiler)\b/i.test(inventoryItemSearchText(item))
    : item.category === category;
}

// Ordering in words (FRD v1.6). "As recorded" is the order the record has always been shown in; the others are the ways a homeowner asks to see it.
export const INVENTORY_DEFAULT_ORDERING = 'RECORDED';
export const INVENTORY_ORDERINGS: readonly OrderingOption[] = [
  { id: 'RECORDED', label: 'As recorded', message: 'Now show them in the order recorded', statement: 'as recorded', test: /\bas recorded\b|\border recorded\b|\busual order\b/i },
  { id: 'NAME', label: 'A to Z', message: 'Now show them by name', statement: 'by name, A to Z', test: /\bby name\b|\balphabetical|\ba[- ]to[- ]z\b/i },
  { id: 'OLDEST', label: 'Oldest first', message: 'Now show them oldest first', statement: 'by oldest purchase first', test: /\boldest first\b|\bearliest purchase|\bpurchased longest ago\b/i },
  { id: 'NEWEST', label: 'Newest first', message: 'Now show them newest first', statement: 'by newest purchase first', test: /\bnewest\b|\bmost recently (?:purchased|installed|bought)\b/i },
  { id: 'UNVERIFIED', label: 'Unverified first', message: 'Now show them with the unverified first', statement: 'with unverified records first', test: /\bunverified\b.{0,20}\bfirst\b|\bnot verified first\b/i },
  // The wording avoids "end of life" and "expiry", which are the lifecycle filter's own words and would turn an order into a filter.
  { id: 'END_OF_LIFE', label: 'Soonest end of life', message: 'Now show them by lifecycle date, soonest first', statement: 'by soonest end of life', test: /\blifecycle date\b|\bsoonest lifecycle\b/i },
  { id: 'SYSTEM', label: 'By system', message: 'Now show them grouped by system', statement: 'grouped by system', test: /\bgrouped? by (?:system|category|type)\b|\bby (?:system|category)\b/i },
];
const priorInventoryOrdering = (prior: AskViewState): string => (isOrderingId(INVENTORY_ORDERINGS, prior.roomScopePhrase) ? prior.roomScopePhrase : INVENTORY_DEFAULT_ORDERING);

type InventoryRow = Awaited<ReturnType<InventoryService['listItems']>>[number];
const FAR = Number.POSITIVE_INFINITY;
/** Sorts a copy by the chosen order; an item with no value for it goes last, and a tie keeps the order it came in. */
export function orderInventory<Row extends InventoryRow>(items: readonly Row[], ordering: string): Row[] {
  const by: Record<string, (item: InventoryRow) => number | string> = {
    NAME: (item) => item.name.toLowerCase(),
    OLDEST: (item) => item.purchasedOn?.getTime() ?? FAR,
    NEWEST: (item) => (item.purchasedOn ? -item.purchasedOn.getTime() : FAR),
    UNVERIFIED: (item) => (item.isVerified ? 1 : 0),
    END_OF_LIFE: (item) => item.expectedExpiryDate?.getTime() ?? FAR,
    SYSTEM: (item) => `${item.category}|${item.name.toLowerCase()}`,
  };
  const key = by[ordering];
  if (!key) return [...items];
  return items.map((item, index) => ({ item, index })).sort((left, right) => {
    const a = key(left.item); const b = key(right.item);
    return (typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b) : (a as number) - (b as number)) || left.index - right.index;
  }).map((entry) => entry.item);
}

/**
 * Merges this turn's declared filter into the prior view. Only the dimension the message names changes; "no filters" clears both.
 * Returns null when there is no prior view or the message names no filter, so an ordinary question is answered as a fresh query.
 */
export function resolveInventoryRefinement(message: string, prior: AskViewState | null | undefined): { status: InventoryStatusFilter; category: InventoryCategoryFilter | null; ordering: string } | null {
  if (!prior || !INVENTORY_STATUS_FILTERS.has(prior.statusFilter)) return null;
  // Only a declared chip or a typed filter phrase refines a result; an ordinary question is answered on its own.
  if (!containsFilterContinuation(message)) return null;
  const priorCategory = prior.domainScopePhrase && INVENTORY_CATEGORY_FILTERS.has(prior.domainScopePhrase) ? prior.domainScopePhrase as InventoryCategoryFilter : null;
  if (INVENTORY_CLEAR_PATTERN.test(message)) return { status: 'ALL', category: null, ordering: INVENTORY_DEFAULT_ORDERING };
  const status: InventoryStatusFilter | null = isIncompleteInventoryRequest(message) ? 'INCOMPLETE'
    : isLifecycleInventoryRequest(message) ? 'LIFECYCLE'
      : INVENTORY_ALL_STATUS_PATTERN.test(message) ? 'ALL' : null;
  const allCategories = INVENTORY_ALL_CATEGORIES_PATTERN.test(message);
  const category = allCategories ? null : detectInventoryCategory(message);
  const ordering = orderingFromWords(INVENTORY_ORDERINGS, message);
  if (!status && !category && !allCategories && !ordering) return null;
  return { status: status ?? prior.statusFilter as InventoryStatusFilter, category: allCategories ? null : category ?? priorCategory, ordering: ordering ?? priorInventoryOrdering(prior) };
}

export function buildInventoryViewState(prior: AskViewState | null | undefined, status: InventoryStatusFilter, category: InventoryCategoryFilter | null, ordering: string = INVENTORY_DEFAULT_ORDERING): AskViewState {
  return {
    resultId: prior?.resultId ?? randomUUID(),
    // Inventory reuses the generic fields: the category key rides in domainScopePhrase, the status focus in statusFilter.
    domainScopePhrase: category,
    dateScopePhrase: null,
    // The chosen order rides in roomScopePhrase, the generic spare scope slot of the view state (null is the order as recorded).
    roomScopePhrase: ordering === INVENTORY_DEFAULT_ORDERING ? null : ordering,
    statusFilter: status,
    selectedTaskId: prior?.selectedTaskId ?? null,
    revision: (prior?.revision ?? 0) + 1,
  };
}

/** The prior view only when the source execution really was an inventory lookup (another domain's view state must never be continued). */
async function loadInventoryViewState(sourceExecutionId: string | null | undefined, userId: string): Promise<AskViewState | null> {
  if (!sourceExecutionId) return null;
  const source = await prisma.askExecution.findFirst({ where: { id: sourceExecutionId, userId }, select: { operationId: true } });
  return source?.operationId === 'INVENTORY_LOOKUP' ? loadAskViewState(sourceExecutionId, userId) : null;
}

/** The declared chips for a collection result; every message round-trips through resolveInventoryRefinement. */
/**
 * `presentCategories` are the recorded categories of this home's items. The electrical and plumbing chips appear only when the home has such items (or one is the active
 * filter), which keeps the chip row inside its density cap and never offers a filter that can only return nothing.
 */
export function inventoryFilterChips(status: InventoryStatusFilter, category: InventoryCategoryFilter | null, ordering: string = INVENTORY_DEFAULT_ORDERING, presentCategories: ReadonlySet<string> = new Set()) {
  return [
    { id: 'status-all', label: 'All items', message: 'Now show all inventory items', active: status === 'ALL' },
    { id: 'status-incomplete', label: 'Missing details', message: 'Only show items with missing details', active: status === 'INCOMPLETE' },
    { id: 'status-lifecycle', label: 'Near end of life', message: 'Only show items nearing end of life', active: status === 'LIFECYCLE' },
    { id: 'category-all', label: 'All categories', message: 'Now show all inventory categories', active: category === null },
    { id: 'category-hvac', label: 'HVAC', message: 'Only show HVAC items', active: category === 'HVAC' },
    { id: 'category-appliance', label: 'Appliances', message: 'Only show appliances', active: category === 'APPLIANCE' },
    { id: 'category-roof', label: 'Roof and exterior', message: 'Only show roof items', active: category === 'ROOF_EXTERIOR' },
    ...(presentCategories.has('ELECTRICAL') || category === 'ELECTRICAL' ? [{ id: 'category-electrical', label: 'Electrical', message: 'Only show electrical items', active: category === 'ELECTRICAL' }] : []),
    ...(presentCategories.has('PLUMBING') || category === 'PLUMBING' ? [{ id: 'category-plumbing', label: 'Plumbing', message: 'Only show plumbing items', active: category === 'PLUMBING' }] : []),
    ...orderingChips(INVENTORY_ORDERINGS, ordering),
    ...(status !== 'ALL' || category || ordering !== INVENTORY_DEFAULT_ORDERING ? [{ id: 'clear-all', label: 'Clear filters', message: INVENTORY_CLEAR_FILTERS_MESSAGE, active: false }] : []),
  ];
}

/** The roof is recorded on the home profile, not as an inventory item: a question about it is answered from the profile rather than "no matching record". */
async function profileRoofAnswer(propertyId: string, message: string, recordVersion: string): Promise<AskOperationResult | null> {
  if (!PROFILE_ROOF_MESSAGE_PATTERN.test(message)) return null;
  const profile = await prisma.property.findUnique({ where: { id: propertyId }, select: { roofReplacementYear: true, roofType: true } });
  if (!profile?.roofReplacementYear) return null;
  const summary = profileRoofSummary({ roofReplacementYear: profile.roofReplacementYear, roofType: profile.roofType ? String(profile.roofType) : null, now: new Date(), roofDefault: capitalCategoryDefault('ROOF'), repairNote: false });
  // The roof's replacement cost as this answer states it (today's dollars, the timeline's roof default), declared so a composed answer keeps one basis.
  const roofDefault = capitalCategoryDefault('ROOF');
  return {
    status: 'ANSWERED', reasonCode: 'INVENTORY_ROOF_FROM_PROFILE', contextVersion: recordVersion,
    blocks: [{ type: 'SUMMARY', id: 'inventory-roof-profile', ...summary, actions: [] }], suggestions: [],
    parameters: { quantities: [{ key: 'item.replacementCost', itemKey: 'ROOF', basis: 'TODAY', minCents: roofDefault.costMinCents, maxCents: roofDefault.costMaxCents }] },
  };
}

/**
 * FR-AUT-1: every inventory item on the home contributes to an inventory answer (counts, filter chips and "this home has N items" reflect all of them, not only
 * the capped rows shown), so all of their ids are declared as sources, plus any history events listed. A home with no items keeps the derived path (the
 * profile-roof answer rests on the property profile). More than the contract's bound fails closed.
 */
export async function inventoryLookupResult(
  userId: string,
  propertyId: string,
  message: string,
  priorViewState?: AskViewState | null,
  targetItemId?: string | null,
): Promise<AskOperationResult> {
  const capture: { itemIds: string[] } = { itemIds: [] };
  const result = await inventoryLookupCore(userId, propertyId, message, priorViewState, targetItemId, capture);
  if (!capture.itemIds.length) return result;
  const events = listedItems(result.blocks).filter((item) => item.entityType === 'HOME_EVENT').map((item) => sourceRef('HomeEvent', item.id));
  return withSources(result, [...capture.itemIds.map((id) => sourceRef('InventoryItem', id)), ...events]);
}

async function inventoryLookupCore(
  userId: string,
  propertyId: string,
  message: string,
  priorViewState: AskViewState | null | undefined,
  targetItemId: string | null | undefined,
  capture: { itemIds: string[] },
): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const listed = await inventoryService.listItems(propertyId, {});
  // The linked Home Records only add to the document count; if they cannot be read the inventory is still answered, with its legacy documents.
  const linkedRecords = await Promise.resolve()
    .then(() => linkedRecordsByEntity({ propertyId, entityType: 'INVENTORY_ITEM', entityIds: listed.map((item) => item.id), role: access.role }))
    .catch((error: unknown) => { logger.warn({ err: error, propertyId }, '[ASK] linked Home Records could not be read for the inventory answer'); return new Map<string, unknown[]>(); });
  const allItems = listed.map((item) => ({ ...item, homeRecordLinks: linkedRecords.get(item.id) ?? [] }));
  capture.itemIds = allItems.map((item) => item.id);
  const recordVersion = createHash('sha256').update(JSON.stringify(allItems.map((item) => ({ id: item.id, updatedAt: item.updatedAt })))).digest('hex');
  if (!allItems.length) {
    const roofOnProfile = await profileRoofAnswer(propertyId, message, recordVersion);
    if (roofOnProfile) return roofOnProfile;
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'INVENTORY_NOT_RECORDED', contextVersion: recordVersion,
      blocks: [{
        type: 'SUMMARY', id: 'inventory-empty', title: 'No inventory items are recorded for this home yet',
        body: 'An empty Living Home Record does not mean the home has no appliances or systems. Add or scan items before Ask can provide item-specific details or history.',
        tone: 'CAUTION',
        actions: [{ ...inventoryAddItemAction(), label: 'Add inventory items' }],
      }],
      suggestions: [],
    };
  }

  // ACUI I-2: a declared filter chip continues the prior result; only the dimension it names changes, and the query is re-run here.
  const refinement = resolveInventoryRefinement(message, priorViewState);
  const historyFocus = !refinement && /\b(?:history|timeline|what happened|repairs?|service(?:d| history)?|maintenance history)\b/i.test(message);
  const incompleteFocus = refinement ? refinement.status === 'INCOMPLETE' : isIncompleteInventoryRequest(message);
  const lifecycleFocus = refinement ? refinement.status === 'LIFECYCLE' : /\b(?:end of life|nearing (?:replacement|expiry)|expir(?:e|y|ing)|oldest systems?)\b/i.test(message);
  const unassignedFocus = !refinement && (
    /\b(?:isn'?t|is not|aren'?t|are not)\s+(?:tied|assigned|linked)\s+to\s+(?:a|any)\s+(?:specific\s+)?room\b/i.test(message)
    || /\b(?:whole[ -]?home|homewide)\s+(?:systems?|items?|inventory|equipment)\b/i.test(message)
  );
  const fewestRoomFocus = !refinement && /\bwhich room\b.{0,35}\b(?:fewest|least)\b.{0,25}\b(?:things|items|stuff)\b/i.test(message);
  const emptyRoomsFocus = !refinement && /\bwhich (?:rooms?|ones)\b.{0,30}\b(?:have\s+no|without|don'?t have|lack|empty|zero)\b.{0,20}\b(?:inventory|items?|things?|stuff)\b|\bempty rooms?\b/i.test(message);
  const roomCountsFocus = !refinement && /\bhow many\b.{0,25}\b(?:inventory\s+)?(?:items?|things?|appliances?)\b.{0,25}\bin\s+each\s+room\b|\b(?:item|inventory)\s+counts?\s+(?:per|by|for\s+each)\s+room\b/i.test(message);
  const qualitativeValueFocus = !refinement && /\b(?:expensive|valuable|high[ -]?value)\b/i.test(message) && !/\$|\b\d[\d,]*\b/.test(message);
  const categoryFilter = refinement ? refinement.category : detectInventoryCategory(message);
  const missingSerialFocus = !refinement && /\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:a\s+|any\s+)?serial(?:\s+(?:number|no))?\b/i.test(message);
  const warrantyFilter = refinement || targetItemId ? null : inventoryWarrantyFilter(message);
  const fieldFilter: InventoryFieldFilter | null = missingSerialFocus ? 'NO_SERIAL' : warrantyFilter;
  // The order: a refinement keeps or changes it; a fresh question may name one ("show my appliances oldest first"); otherwise as recorded.
  const ordering = refinement ? refinement.ordering : (orderingFromWords(INVENTORY_ORDERINGS, message) ?? INVENTORY_DEFAULT_ORDERING);
  const specific = refinement ? undefined : findSpecificInventoryAlias(message);
  // Browser run 2026-12-14 (RI-23): a recorded room with no items is still a room. Its name comes from the room list, so
  // "show everything in the guest bedroom" is an honest empty-room answer, not an item search for "guest bedroom".
  const namedRoom = refinement ? null : requestedRoomName(message, allItems.map((item) => item.room?.name));
  // requestedRoomName also answers with a common room word ("guest bedroom"); only a room that holds an item counts here.
  const itemRoomScope = namedRoom && allItems.some((item) => roomNameMatches(item.room?.name, namedRoom)) ? namedRoom : null;
  const emptyRecordedRooms = refinement || targetItemId || itemRoomScope || !/\b(?:in|inside)\s+(?:the\s+|my\s+|our\s+)?[a-z]/i.test(message)
    ? [] : (await prisma.inventoryRoom.findMany({ where: { propertyId }, select: { name: true }, take: 200 })).map((room) => room.name);
  const anyRoomScope = itemRoomScope ?? (refinement ? null : requestedRoomName(message, emptyRecordedRooms)) ?? namedRoom;
  // A room word the home has not recorded is answered in the person's own words: "the guest bedroom", not "bedroom" (browser re-run 2026-12-15, RI-23).
  const roomScope = anyRoomScope && !itemRoomScope && !emptyRecordedRooms.some((name) => roomNameMatches(name, anyRoomScope)) ? (statedRoomPhrase(message, anyRoomScope) ?? anyRoomScope) : anyRoomScope;
  // A common room word the home has not recorded ("garage") still narrows to nothing, as before; only a recorded room is "empty".
  const roomIsRecorded = Boolean(itemRoomScope) || (roomScope !== null && emptyRecordedRooms.some((name) => roomNameMatches(name, roomScope)));
  const roomScopeLabel = roomScope
    ? (emptyRecordedRooms.find((name) => roomNameMatches(name, roomScope)) ?? `${roomScope.charAt(0).toUpperCase()}${roomScope.slice(1)}`)
    : null;
  // "The item details in each room" asks for every item, grouped by room, not for the items whose text happens to contain the word "room".
  const eachRoomFocus = !refinement && !specific && EACH_ROOM_PATTERN.test(message);
  // The declared "View this item" action sends `Show inventory item "<name>"`: resolve that quoted name exactly instead of
  // letting the word "inventory" turn it into a whole-home list.
  const quotedName = refinement ? null : /^\s*show inventory item\s+"(.+)"\s*$/i.exec(message)?.[1]?.trim().toLowerCase() ?? null;
  const exactNameMatches = quotedName ? allItems.filter((item) => item.name.trim().toLowerCase() === quotedName) : [];
  const genericList = /\b(?:inventory|systems?|equipment|appliances?)\b/i.test(message) && !specific && !categoryFilter && !exactNameMatches.length;
  const tokens = inventorySearchTokens(message);
  // Condition, age, install or purchase year, cost and "oldest": answered from the recorded fields, never guessed (support/inventoryAttributeFilter.ts).
  const attributeFilter = refinement || targetItemId || specific ? null : parseInventoryAttributeFilter(message);
  let attributeOutcome: FilterOutcome<unknown> | null = null;

  if (emptyRoomsFocus && !roomCountsFocus) {
    const rooms = await prisma.inventoryRoom.findMany({
      where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } }, take: 200,
    });
    const empty = rooms.filter((room) => room._count.items === 0);
    // The answer names a gap the person can close, so each room carries its own add action (the create form opens with that room
    // chosen); a viewer gets an explicit empty declaration and the reason instead of a silently missing button (review 2026-12-16).
    const canAddItems = access.role !== HouseholdRole.VIEWER;
    const roomBlocks: AskPresentationBlock[] = empty.length ? [{
      type: 'GROUPED_LIST', filters: [], id: 'property-rooms', title: 'Empty rooms',
      description: canAddItems ? 'Choose a room to add its first item.' : INVENTORY_ADD_ROLE_NOTE,
      presentation: { pattern: 'ROOM_MAP', focused: true },
      sections: [{
        id: 'rooms', title: 'Empty rooms', count: empty.length,
        items: empty.slice(0, 50).map((room) => ({
          id: room.id, title: room.name, description: null, entityType: 'INVENTORY_ROOM', href: null, status: null,
          floorLevel: typeof room.floorLevel === 'number' ? room.floorLevel : null,
          countLabel: 'No items yet',
          meta: [String(room.type ?? '').toLowerCase().replace(/_/g, ' '), 'No items yet'].filter(Boolean),
          actions: canAddItems ? [inventoryAddItemToRoomRowAction(true)] : [],
        })),
      }],
      actions: [],
    } as AskPresentationBlock] : [];
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_EMPTY_ROOMS', contextVersion: recordVersion,
      calculationProvenance: 'AUTHORITATIVE_ONLY',
      blocks: [{
        type: 'SUMMARY', id: 'inventory-empty-rooms',
        title: !rooms.length
          ? 'No rooms saved yet'
          : empty.length === 0
            ? `All ${rooms.length} rooms have items`
            : `${empty.length} of ${rooms.length} rooms don’t have any items yet`,
        body: !rooms.length
          ? 'Add rooms first to organize items around your home.'
          : empty.length === 0
            ? 'Every room has at least one item saved. Whole-home systems aren’t counted as a room.'
            : canAddItems
              ? 'Choose a room below to add its first item. Whole-home systems aren’t counted as a room.'
              : `${INVENTORY_ADD_ROLE_NOTE} Whole-home systems aren’t counted as a room.`,
        tone: 'DEFAULT', actions: [],
      }, ...roomBlocks], suggestions: [],
    };
  }

  if (roomCountsFocus) {
    const rooms = await prisma.inventoryRoom.findMany({
      where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } }, take: 200,
    });
    const wholeHomeCount = allItems.filter((item) => !item.roomId).length;
    const roomAssignedCount = allItems.length - wholeHomeCount;
    const emptyCount = rooms.filter((room) => room._count.items === 0).length;
    const canAddItems = access.role !== HouseholdRole.VIEWER;
    const roomBlocks: AskPresentationBlock[] = rooms.length ? [{
      type: 'GROUPED_LIST', filters: [], id: 'property-rooms', title: 'Items by room',
      description: 'Select any room to see what’s inside.',
      presentation: { pattern: 'ROOM_MAP', focused: true },
      sections: [{
        id: 'rooms', title: 'Rooms', count: rooms.length,
        items: rooms.slice(0, 50).map((room) => ({
          id: room.id, title: room.name, description: null, entityType: 'INVENTORY_ROOM', href: null, status: null,
          floorLevel: typeof room.floorLevel === 'number' ? room.floorLevel : null,
          countLabel: room._count.items === 0 ? 'No items yet' : `${room._count.items} ${room._count.items === 1 ? 'item' : 'items'}`,
          meta: [String(room.type ?? '').toLowerCase().replace(/_/g, ' '), room._count.items === 0 ? 'No items yet' : `${room._count.items} ${room._count.items === 1 ? 'item' : 'items'}`].filter(Boolean),
          actions: canAddItems ? [inventoryAddItemToRoomRowAction(room._count.items === 0)] : [],
        })),
      }],
      actions: [],
    } as AskPresentationBlock] : [];
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_ROOM_COUNTS', contextVersion: recordVersion,
      calculationProvenance: 'AUTHORITATIVE_ONLY',
      blocks: [{
        type: 'SUMMARY', id: 'inventory-room-counts',
        title: wholeHomeCount
          ? `${allItems.length} ${allItems.length === 1 ? 'item' : 'items'} total: ${roomAssignedCount} in rooms, ${wholeHomeCount} whole-home`
          : `${allItems.length} ${allItems.length === 1 ? 'item' : 'items'} across ${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'}`,
        body: [
          rooms.length ? 'Select any room below to see what’s inside.' : 'No rooms are saved yet.',
          wholeHomeCount > 0 ? `${wholeHomeCount} whole-home ${wholeHomeCount === 1 ? 'system isn’t' : 'systems aren’t'} tied to a single room.` : null,
          emptyCount > 0 ? `${emptyCount} ${emptyCount === 1 ? 'room has' : 'rooms have'} no items yet.` : null,
        ].filter(Boolean).join(' '),
        tone: 'DEFAULT', actions: [],
      }, ...roomBlocks], suggestions: [],
    };
  }

  if (fewestRoomFocus) {
    const rooms = await prisma.inventoryRoom.findMany({
      where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } }, take: 200,
    });
    const minimum = rooms.length ? Math.min(...rooms.map((room) => room._count.items)) : 0;
    const fewest = rooms.filter((room) => room._count.items === minimum);
    const canAddItems = access.role !== HouseholdRole.VIEWER;
    const roomBlocks: AskPresentationBlock[] = fewest.length ? [{
      type: 'GROUPED_LIST', filters: [], id: 'property-rooms', title: fewest.length === 1 ? 'Room with fewest items' : 'Rooms tied for fewest items',
      description: canAddItems ? 'Open any room to see or add items.' : `Open any room to see its items. ${INVENTORY_ADD_ROLE_NOTE}`,
      presentation: { pattern: 'ROOM_MAP', focused: true },
      sections: [{
        id: 'rooms', title: 'Rooms', count: fewest.length,
        items: fewest.slice(0, 50).map((room) => ({
          id: room.id, title: room.name, description: null, entityType: 'INVENTORY_ROOM', href: null, status: null,
          floorLevel: typeof room.floorLevel === 'number' ? room.floorLevel : null,
          countLabel: room._count.items === 0 ? 'No items yet' : `${room._count.items} ${room._count.items === 1 ? 'item' : 'items'}`,
          meta: [String(room.type ?? '').toLowerCase().replace(/_/g, ' '), room._count.items === 0 ? 'No items yet' : `${room._count.items} ${room._count.items === 1 ? 'item' : 'items'}`].filter(Boolean),
          actions: canAddItems ? [inventoryAddItemToRoomRowAction(room._count.items === 0)] : [],
        })),
      }],
      actions: [],
    } as AskPresentationBlock] : [];
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_ROOM_MINIMUM_COUNT', contextVersion: recordVersion,
      calculationProvenance: 'AUTHORITATIVE_ONLY',
      blocks: [{
        type: 'SUMMARY', id: 'inventory-room-minimum',
        title: !fewest.length
          ? 'No rooms saved yet'
          : fewest.length === 1
            ? `${fewest[0].name} has the fewest items (${minimum})`
            : `${fewest.length} rooms are tied with the fewest items (${minimum} each)`,
        body: fewest.length ? `Compared all ${rooms.length} rooms (including empty rooms). Open any room below to add items.` : 'Add rooms first to compare room counts.',
        tone: 'DEFAULT', actions: [],
      }, ...roomBlocks], suggestions: [],
    };
  }

  // Browser run 2026-12-16: "What is the total value of my inventory?" got "nothing in your home record answers this". The recorded costs answer it,
  // and the items without one are counted, never estimated.
  if (!refinement && INVENTORY_VALUE_QUESTION.test(message)) {
    const cents = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
    const replacement = allItems.map((item) => cents((item as { replacementCostCents?: unknown }).replacementCostCents)).filter((value): value is number => value !== null);
    const purchase = allItems.map((item) => cents((item as { purchaseCostCents?: unknown }).purchaseCostCents)).filter((value): value is number => value !== null);
    const dollars = (total: number) => `$${Math.round(total / 100).toLocaleString('en-US')}`;
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const none = !replacement.length && !purchase.length;
    return {
      status: none ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: none ? 'INVENTORY_VALUE_NOT_RECORDED' : 'INVENTORY_VALUE_TOTALLED', contextVersion: recordVersion,
      ...(none ? {} : { calculationProvenance: 'AUTHORITATIVE_ONLY' as const }),
      blocks: [{
        type: 'SUMMARY', id: 'inventory-value',
        title: none ? 'No item values are recorded yet' : replacement.length ? `Recorded replacement value: ${dollars(sum(replacement))}` : `Recorded purchase prices: ${dollars(sum(purchase))}`,
        body: none
          ? `None of your ${allItems.length} items has a purchase price or replacement cost recorded, so I can’t total their value. Add a cost to an item to include it.`
          : [
            replacement.length ? `Replacement cost is saved for ${replacement.length} of ${allItems.length} items, totaling ${dollars(sum(replacement))}.` : null,
            purchase.length ? `Purchase price is saved for ${purchase.length} of ${allItems.length} items, totaling ${dollars(sum(purchase))}.` : null,
            'Items with no cost recorded are not included, so the true value is higher.',
          ].filter(Boolean).join(' '),
        tone: none ? 'CAUTION' : 'DEFAULT', actions: [inventoryShowAllAction('SECONDARY')],
      }],
      suggestions: [],
    };
  }

  if (qualitativeValueFocus) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'INVENTORY_VALUE_THRESHOLD_REQUIRED', contextVersion: recordVersion,
      ...durableFreeTextClarification('INVENTORY_LOOKUP', 'What recorded dollar amount should count as expensive? For example, “items over $1,000 in the basement”.'),
      blocks: [{ type: 'SUMMARY', id: 'inventory-value-threshold', title: 'What should count as expensive?', body: 'Give a dollar amount (for example, “items over $1,000 in the basement”) so Cozy can filter by your saved item costs.', tone: 'DEFAULT', actions: [] }], suggestions: [],
    };
  }

  let matches = allItems;
  if (targetItemId) {
    matches = allItems.filter((item) => item.id === targetItemId);
  } else if (exactNameMatches.length) {
    matches = exactNameMatches;
  } else if (categoryFilter) {
    matches = allItems.filter((item) => inventoryMatchesCategory(item, categoryFilter));
  } else if (refinement) {
    // Every item, then the status focus below: a filter never depends on the words of an earlier question.
    matches = allItems;
  } else if (unassignedFocus) {
    matches = allItems.filter((item) => !item.roomId);
  } else if (specific) {
    matches = allItems.filter((item) => specific.terms.some((term) => containsWholeWord(inventoryItemSearchText(item), term)));
  } else if (eachRoomFocus) {
    matches = allItems;
  } else if (attributeFilter) {
    // The words of an attribute question ("older", "years", "poor") are not item names; the filter below decides, so no token search narrows first.
    matches = allItems;
  } else if (fieldFilter) {
    // "which items have a warranty", "which are missing a serial number": every item, then the field filter below; those words are not item names.
    matches = allItems;
  } else if ((lifecycleFocus || incompleteFocus) && !roomScope) {
    // Browser re-run 2026-12-16: "Show items near end of life" searched item names for "near", "end" and "life", found none, and said nothing
    // matched though the washer dryer is past its expected life. A status question filters every item below; its words are not item names.
    matches = allItems;
  } else if (roomScope && !roomlessTokens(tokens, roomScope).length) {
    // Only the room was named ("everything in the guest bedroom"): every item, then the room filter below.
    matches = allItems;
  } else if (!genericList && tokens.length) {
    const scored = allItems.map((item) => ({
      item,
      score: tokens.reduce((score, token) => score + (inventoryItemSearchText(item).includes(token) ? 1 : 0), 0),
    })).filter((candidate) => candidate.score > 0).sort((left, right) => right.score - left.score || right.item.updatedAt.getTime() - left.item.updatedAt.getTime());
    const topScore = scored[0]?.score ?? 0;
    matches = scored.filter((candidate) => candidate.score === topScore).map((candidate) => candidate.item);
  }

  if (attributeFilter) {
    const outcome = applyInventoryAttributeFilter(matches, attributeFilter);
    matches = outcome.items;
    attributeOutcome = outcome;
  }

  // A named room is an intersection with every other inventory selector. It is
  // never merely another search token, and an unrecorded room yields no match
  // instead of leaking an item from a different location.
  // If the item itself is unambiguous but its requested room is not, keep the record visible and explain the location mismatch. This is
  // especially important for systems such as a furnace that are deliberately recorded for the whole home rather than inside Basement.
  const matchesBeforeRoomScope = matches;
  let roomMismatchItem: typeof allItems[number] | null = null;
  if (roomScope) {
    matches = matches.filter((item) => roomNameMatches(item.room?.name, roomScope));
    if (!matches.length && specific && matchesBeforeRoomScope.length === 1) {
      roomMismatchItem = matchesBeforeRoomScope[0];
      matches = matchesBeforeRoomScope;
    }
  }
  if (missingSerialFocus) matches = matches.filter((item) => !item.serialNumber?.trim() && !item.serialNo?.trim());
  if (warrantyFilter) matches = matches.filter((item) => Boolean(item.itemWarrantyId) === (warrantyFilter === 'WITH_WARRANTY'));

  if (incompleteFocus) {
    matches = matches.filter((item) => inventoryMissingFacts(item).length > 0)
      .sort((left, right) => inventoryMissingFacts(right).length - inventoryMissingFacts(left).length);
  } else if (lifecycleFocus) {
    const horizon = inventoryLifecycleHorizon();
    matches = matches.filter((item) => item.expectedExpiryDate && item.expectedExpiryDate <= horizon)
      .sort((left, right) => (left.expectedExpiryDate?.getTime() ?? Number.POSITIVE_INFINITY) - (right.expectedExpiryDate?.getTime() ?? Number.POSITIVE_INFINITY));
  }

  // The chosen order applies to what is left, after the focus has filtered it (an explicit order wins over a focus's own).
  if (ordering !== INVENTORY_DEFAULT_ORDERING && !targetItemId) matches = orderInventory(matches, ordering);

  if (!matches.length && refinement) {
    // A filter that matches nothing still continues the result and keeps every chip, so the homeowner can widen or clear it.
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_FILTER_NO_MATCH', contextVersion: recordVersion,
      parameters: { viewState: buildInventoryViewState(priorViewState, refinement.status, refinement.category, ordering) },
      blocks: [{
        type: 'SUMMARY', id: 'inventory-summary', title: 'No inventory records match these filters', headline: 'No items match these filters.',
        supportLine: `This home has ${allItems.length} item${allItems.length === 1 ? '' : 's'}. Clear or adjust a filter to see them.`,
        body: `This home has ${allItems.length} item${allItems.length === 1 ? '' : 's'}, but none match the selected filters.`, tone: 'DEFAULT',
        actions: [],
      }, {
        type: 'GROUPED_LIST', id: 'inventory-results',
        title: isIncompleteInventoryRequest(message) ? 'Incomplete inventory records' : isLifecycleInventoryRequest(message) ? 'Items nearing the end of their expected life' : 'Inventory details',
        filters: inventoryFilterChips(refinement.status, refinement.category, ordering, new Set(allItems.map((item) => String(item.category)))),
        sections: [{ id: 'items', title: 'Living Home Record', count: 0, items: [] }],
        actions: [
          ...(access.role !== HouseholdRole.VIEWER ? [inventoryAddItemAction()] : []),
        ],
      }],
      suggestions: [],
    };
  }

  if (!matches.length && roomScope && !specific && !attributeFilter && !categoryFilter && !incompleteFocus && !lifecycleFocus && !fieldFilter && !roomlessTokens(tokens, roomScope).length) {
    const recorded = roomIsRecorded;
    const recoveryActions = access.role === HouseholdRole.VIEWER
      ? [inventoryShowAllAction()]
      : recorded
        ? [roomScopeLabel ? inventoryAddItemHereAction(roomScopeLabel) : inventoryAddItemAction()]
        : [{
            id: 'add-missing-room', label: `Add ${roomScope}`.slice(0, 80), interactionType: 'START_WORKFLOW' as const,
            message: `Add a room called ${roomScope}`, operationId: 'ROOM_CREATE' as const, style: 'PRIMARY' as const,
          }, inventoryShowAllAction('SECONDARY')];
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_ROOM_EMPTY', contextVersion: recordVersion,
      blocks: [{
        type: 'SUMMARY', id: 'inventory-room-empty', title: recorded ? `Nothing is recorded in the ${roomScope} yet` : `There is no ${roomScope} recorded for this home`,
        body: recorded
          ? `The ${roomScope} is a recorded room with no inventory items in it. Ask won’t guess what is in a room; add items to record them.`
          : `This home has ${allItems.length} visible inventory item${allItems.length === 1 ? '' : 's'}, none of them in a room called ${roomScope}.`,
        tone: 'DEFAULT',
        actions: recoveryActions,
      }],
      suggestions: [],
    };
  }

  if (!matches.length) {
    const roofOnProfile = await profileRoofAnswer(propertyId, message, recordVersion);
    if (roofOnProfile) return roofOnProfile;
    const focus = fieldFilter ? `an item with ${INVENTORY_FIELD_FILTER_PHRASE[fieldFilter]}` : attributeFilter ? `an inventory record that matches this (judged by ${attributeOutcome?.basis ?? 'the recorded fields'})` : incompleteFocus ? 'incomplete inventory records' : lifecycleFocus ? 'items with a recorded end-of-life date in the next three years' : 'a matching inventory record';
    return {
      status: 'ANSWERED', reasonCode: 'INVENTORY_MATCH_NOT_FOUND', contextVersion: recordVersion,
      blocks: [{
        type: 'SUMMARY', id: 'inventory-no-match', title: `I could not find ${focus}`,
        body: `This home has ${allItems.length} visible inventory item${allItems.length === 1 ? '' : 's'}, but none match this request. Ask will not infer an unrecorded appliance or system from general property data.`,
        tone: 'DEFAULT',
        actions: [inventoryShowAllAction()],
      }],
      suggestions: [],
    };
  }

  const needsEntity = matches.length > 1 && (historyFocus || Boolean(specific));
  if (needsEntity) {
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'MULTIPLE_INVENTORY_MATCHES', contextVersion: recordVersion,
      ...durableFreeTextClarification('INVENTORY_LOOKUP', 'Which inventory item do you mean? Add its room, brand, model, or exact name.'),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'inventory-entity-selection', title: 'Which inventory item do you mean?',
        description: 'More than one Living Home Record matches this question. Open the intended item, or ask again using its room, brand, or model.',
        sections: [{
          id: 'matches', title: 'Matching records', count: matches.length,
          // IW-PRIN-002 fix: entityType added so this disambiguation list
          // also routes through InventoryResultList (GroupedListBlock.tsx
          // matches both 'inventory-results' and this block's id) instead
          // of the generic renderer's plain href -- selecting an ambiguous
          // match now opens inline detail instead of implicitly ejecting to
          // /inventory before the homeowner even confirmed which item they meant.
          items: matches.slice(0, MAX_RESULT_ITEMS).map((item) => ({
            id: item.id, title: item.name, entityType: 'INVENTORY_ITEM', actions: inventoryCorrectionItemActions(access.role !== HouseholdRole.VIEWER), description: [item.brand ?? item.manufacturer, item.model ?? item.modelNumber].filter(Boolean).join(' ') || null,
            meta: [item.room?.name, inventoryCategoryLabel(item.category), `Updated ${humanDate(item.updatedAt) ?? 'date unavailable'}`].filter((value): value is string => Boolean(value)),
            status: item.condition, href: null,
          })),
        }],
        actions: [],
      }],
      suggestions: [],
    };
  }

  // A refined list stays a list even at one row, so its chips (and the way back) never disappear. So does a request for the whole inventory or for
  // what a room holds: with one item it opened that item, and the way to add the second was gone (review 2026-12-31).
  const roomContents = Boolean(roomScope) && !specific && !roomlessTokens(tokens, roomScope!).length;
  const wantsCollection = (genericList || eachRoomFocus || roomContents) && !targetItemId && !quotedName && !attributeFilter && !lifecycleFocus && !incompleteFocus && !historyFocus && !roomMismatchItem;
  const selectedItem = !refinement && !fieldFilter && !wantsCollection && matches.length === 1 ? matches[0] : null;
  // Keep simple item lookups clean and scannable (the item card already offers Complete this item and inline detail without dumping an unrequested lifecycle form).
  const captureRequests: AskCaptureRequest[] = [];

  const shown = matches.slice(0, MAX_RESULT_ITEMS);
  // The answer-trust contract (askInventoryIntent) keys the list title on the words of THIS question, so a chip like "Only show HVAC
  // items" is titled "Inventory details" even when a status focus carried over from the prior view; the headline states the real scope.
  const listTitle = isIncompleteInventoryRequest(message) ? 'Incomplete inventory records' : isLifecycleInventoryRequest(message) ? 'Items nearing the end of their expected life' : 'Inventory details';
  const freshCollection = !specific && !historyFocus && (genericList || eachRoomFocus || Boolean(categoryFilter) || incompleteFocus || lifecycleFocus || Boolean(attributeFilter) || Boolean(fieldFilter));
  const collectionView = !selectedItem && (Boolean(refinement) || freshCollection);
  const activeStatus: InventoryStatusFilter = incompleteFocus ? 'INCOMPLETE' : lifecycleFocus ? 'LIFECYCLE' : 'ALL';
  const viewState = collectionView ? buildInventoryViewState(priorViewState, activeStatus, categoryFilter, ordering) : null;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'inventory-summary',
    title: selectedItem
      ? (roomMismatchItem
        ? `${selectedItem.name} is recorded ${selectedItem.room?.name ? `in the ${selectedItem.room.name}` : 'for the whole home'}, not in the ${roomScopeLabel}`
        : /\b(?:do|does)\s+(?:we|i)\s+already\s+have\b/i.test(message)
        ? `Yes — ${selectedItem.name} is recorded${selectedItem.room?.name ? ` in the ${selectedItem.room.name}` : ' as a whole-home item'}`
        : (itemLeadFact(selectedItem, message)?.title ?? `Your ${selectedItem.name}`))
      : `${matches.length} ${matches.length === 1 ? 'item matches' : 'items match'}`,
    body: selectedItem
      ? `${roomMismatchItem ? `${selectedItem.name} is on your home record, but its saved location does not match ${roomScopeLabel}. ` : (itemLeadFact(selectedItem, message)?.sentence ?? '')}${inventoryMissingFacts(selectedItem).length ? `Not added yet: ${inventoryMissingFacts(selectedItem).join(', ')}. Adding them helps Cozy track age, warranty, and coverage.` : 'All core details are saved for this item.'}`
      : `${fieldFilter === 'NO_SERIAL' ? (matches.length === allItems.length ? `None of your ${allItems.length} items has a serial number yet. ` : `${matches.length} of your ${allItems.length} items don’t have a serial number yet. `) + 'You can scan the rating plate anytime from the + button. ' : ''}${shown.length === matches.length ? '' : `Showing the first ${shown.length}.`}${attributeOutcome ? unjudgedSentence(attributeOutcome) : ''}`.trim() || 'Open any item to see its details.',
    tone: selectedItem && inventoryMissingFacts(selectedItem).length ? 'CAUTION' : 'DEFAULT',
    // I-1: the calm anatomy for a list: a counted headline and chips. A single item keeps its own title and body (the calm answer shows
    // an undeclared summary as title plus plain text, so nothing is dropped). The full-record link also rides on the list (below).
    ...(selectedItem ? {} : inventoryCalmCopy({
      matchCount: matches.length, shownCount: shown.length, incompleteFocus, lifecycleFocus,
      categoryLabel: categoryFilter ? INVENTORY_CATEGORY_LABELS[categoryFilter] : null,
      roomLabel: roomIsRecorded ? roomScope : null,
      unassignedFocus,
      fieldFilter,
      missingCount: matches.filter((item) => inventoryMissingFacts(item).length > 0).length,
      lifecycleCount: matches.filter((item) => item.expectedExpiryDate && item.expectedExpiryDate <= inventoryLifecycleHorizon()).length,
    })),
    actions: [],
  }, {
    // ASK_COZY_INLINE_WORKSPACE_FRD Phase 3: block id 'inventory-results' is
    // matched by GroupedListBlock.tsx to render InventoryResultList instead
    // of the generic list, giving item titles inline detail (a direct
    // canonical GET, same pattern as Maintenance's inline task detail) in
    // place of navigating to /inventory. Contributor item actions use the registered
    // INVENTORY_ITEM_CORRECT operation; an incomplete-record continuation narrows them
    // to fields that are actually missing. 'inventory-entity-selection' above is also routed through
    // InventoryResultList as of the same day -- selecting an ambiguous match
    // opens inline detail instead of implicitly ejecting to /inventory.
    // 'inventory-history' below is still unaffected and hands off via a bare
    // href (it lists HomeEvent timeline entries, a different entity type
    // with no inline detail component yet) -- a genuine remaining "broader
    // entry points" gap, matching Maintenance's own flagship-first shape.
    type: 'GROUPED_LIST', filters: viewState ? inventoryFilterChips(activeStatus, categoryFilter, ordering, new Set(allItems.map((item) => String(item.category)))) : [], id: 'inventory-results', title: listTitle,
    description: lifecycleFocus
      ? 'Only items with a recorded expected-expiry date within the next three years are included.'
      : incompleteFocus
        ? 'Choose an item to add or correct its missing recorded fields. Documents can be attached from item detail; coverage links remain available in Home Inventory.'
        : null,
    sections: [{
      id: 'items', title: 'Living Home Record', count: matches.length,
      items: shown.map((item) => {
        const missingFacts = inventoryMissingFacts(item);
        const canManageItem = access.role !== HouseholdRole.VIEWER;
        const missingActions = missingFacts.length ? inventoryMissingCorrectionActions(item, canManageItem) : undefined;
        const correctionActions = inventoryCorrectionItemActions(canManageItem);
        const missingActionIds = new Set((missingActions ?? []).map((action) => action.id));
        const itemActions = incompleteFocus
          ? missingActions
          : missingActions && correctionActions
            ? [...missingActions, ...correctionActions.filter((action) => !missingActionIds.has(action.id))]
            : correctionActions;
        const identity = [item.brand ?? item.manufacturer, item.model ?? item.modelNumber].filter(Boolean).join(' ');
        const lifecycleDate = item.purchasedOn;
        return {
          id: item.id, title: item.name, entityType: 'INVENTORY_ITEM', actions: itemActions,
          description: incompleteFocus && missingFacts.length ? `Missing: ${missingFacts.join(', ')}` : item.notes,
          meta: [
            // Room and category are independent facts, so a row shows both (room stays first: room grouping reads meta[0]). A one-field
            // filter adds the fact that made the row match (RI-47).
            item.room?.name ?? null,
            inventoryCategoryLabel(item.category),
            fieldFilter === 'WITHOUT_WARRANTY' ? 'No warranty linked' : fieldFilter === 'WITH_WARRANTY' ? 'Warranty linked' : fieldFilter === 'NO_SERIAL' ? 'Serial number not recorded' : null,
            identity || 'Brand/model not recorded',
            lifecycleDate ? `Purchased ${itemDateWords(itemDateText(item, 'purchasedOn'))}` : 'Purchase date not recorded',
            // Browser run 2026-12-16: a Washer Dryer past its recorded expected life (Jan 2025) read the same as one inside it.
            item.expectedExpiryDate ? (new Date(item.expectedExpiryDate).getTime() < Date.now() ? `Past expected life (${humanDate(item.expectedExpiryDate)})` : `Expected to last until ${humanDate(item.expectedExpiryDate)}`) : null,
            `${itemDocumentCount(item)} document${itemDocumentCount(item) === 1 ? '' : 's'}`,
            // "Verified record" on a row with most details missing read as "complete"; it is said only when the checked details are present.
            item.isVerified ? (inventoryMissingFacts(item).length ? null : 'Verified record') : 'Not verified',
          ].filter((value): value is string => Boolean(value)),
          status: item.condition, href: null,
        };
      }),
    }],
    // I-1: "Add an item" is the one dominant step; the full inventory page is a quiet secondary link (shown by the calm answer only).
    // A focused item answer already offers corrections on that item. A global
    // "Add an item" beside it is unrelated and competes with the requested
    // record; keep the collection-level add affordance for list answers only.
    actions: selectedItem || specific
      ? []
      : [...(access.role !== HouseholdRole.VIEWER ? [roomContents && shown[0]?.room?.name ? inventoryAddItemHereAction(shown[0].room.name) : inventoryAddItemAction()] : [])],
  }];
  // Presentation Quality 2A: the whole filtered set was read; at most MAX_RESULT_ITEMS are delivered and this handler has no
  // continuation, so a larger set is truncated with no next page (the list shows "Showing X of Y", not a Next control).
  // The answer says how it is ordered, so the homeowner never loses orientation.
  const summaryBlock = blocks[0];
  if (summaryBlock.type === 'SUMMARY' && viewState) {
    const line = withOrdering(summaryBlock.supportLine, INVENTORY_ORDERINGS, ordering, INVENTORY_DEFAULT_ORDERING);
    if (line) summaryBlock.supportLine = line;
  }
  if (eachRoomFocus && !selectedItem) {
    const grouped = blocks.find((block) => block.type === 'GROUPED_LIST' && block.id === 'inventory-results');
    if (grouped && grouped.type === 'GROUPED_LIST') {
      const roomByItemId = new Map(shown.map((item) => [item.id, item.room?.name ?? null]));
      const wholeHomeIds = new Set(shown.filter((item) => WHOLE_HOME_CATEGORIES.has(String(item.category))).map((item) => item.id));
      grouped.sections = groupRowsByRoom(grouped.sections.flatMap((section) => section.items), (row) => roomByItemId.get(row.id), (row) => wholeHomeIds.has(row.id));
      grouped.description = 'Grouped by the room each item is recorded in.';
    }
  }
  // The descriptor belongs on the list itself; blocks[0] is always the summary.
  const resultsBlock = blocks.find((block) => block.type === 'GROUPED_LIST' && block.id === 'inventory-results');
  if (resultsBlock && resultsBlock.type === 'GROUPED_LIST') resultsBlock.collection = collectionDescriptor({ sourceTotal: matches.length, fetchedCount: matches.length, sections: resultsBlock.sections, nextPageAvailable: false });

  if (historyFocus && selectedItem) {
    // The same reader as the mobile app's item card, so a completed task on this item is in both.
    const { events, more } = await readItemHistory({ userId, propertyId, itemId: selectedItem.id, take: MAX_RESULT_ITEMS });
    // The history is what was asked for, so it is said first and listed first; missing details stay on the item's own row.
    const lead = blocks[0];
    if (lead.type === 'SUMMARY' && !roomMismatchItem) {
      const total = events.length + more;
      lead.title = total ? `${selectedItem.name}: ${total} ${total === 1 ? 'entry' : 'entries'} in its history` : `Nothing in the history of ${selectedItem.name} yet`;
      lead.body = total ? `Most recent: ${events[0].title}${humanDate(events[0].occurredAt) ? `, ${humanDate(events[0].occurredAt)}` : ''}.` : 'Its purchase, repairs and completed tasks show here once they are recorded.';
      lead.tone = 'DEFAULT';
    }
    blocks.splice(1, 0, {
      // ASK_COZY_INLINE_WORKSPACE_FRD Phase 3: entityType lets
      // GroupedListBlock.tsx route this block through HomeEventResultList
      // (the disambiguation-list fix's own follow-up) instead of the
      // generic renderer's bare href -- opening event detail inline
      // instead of ejecting to the inventory item's page for a
      // per-event question the homeowner never asked.
      type: 'GROUPED_LIST', filters: [], id: 'inventory-history', title: `${selectedItem.name} history`,
      description: events.length ? 'Newest first.' : 'Nothing recorded yet.',
      sections: [{
        id: 'events', title: 'Timeline', count: events.length + more,
        items: events.map((event) => ({
          id: event.id, title: event.title, entityType: 'HOME_EVENT', actions: homeEventEditItemActions(access.role !== HouseholdRole.VIEWER), description: event.summary,
          meta: [humanDate(event.occurredAt) ?? 'Date unavailable', event.type.toLowerCase().replace(/_/g, ' '), event.verificationStatus.toLowerCase().replace(/_/g, ' '), event.sourceBadge.toLowerCase().replace(/_/g, ' ')],
          status: event.datePrecision, href: null,
        })),
      }],
      actions: [],
    });
  }

  blocks.push({
    type: 'EVIDENCE', id: 'inventory-evidence', title: 'Record freshness',
    items: shown.slice(0, 15).map((item) => ({
      label: item.name,
      source: `Home Inventory · ${item.sourceType.toLowerCase().replace(/_/g, ' ')}${item.verificationSource ? ` · ${item.verificationSource.toLowerCase().replace(/_/g, ' ')}` : ''}`,
      observedAt: item.updatedAt.toISOString(),
    })),
  });

  // A read of incomplete records should lead to those exact records, not fall
  // through to generic starter prompts. Keep the nomination bounded across the
  // whole answer; finalization still rechecks role, entity ownership, freshness,
  // history, and presentation deduplication before showing anything.
  const candidateItems = incompleteFocus ? shown : selectedItem ? [selectedItem] : [];
  const suggestedNextActionCandidates = access.role === HouseholdRole.VIEWER ? [] : candidateItems.flatMap((item) =>
    inventoryMissingDetailCandidates(item, {
      propertyId,
      sourceOperationId: 'INVENTORY_LOOKUP',
      limit: 3,
    }),
  ).slice(0, 3);

  return {
    status: captureRequests.length || (selectedItem ? inventoryMissingFacts(selectedItem).length > 0 : false) ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length ? 'INVENTORY_LIFECYCLE_CONTEXT_OPTIONAL' : selectedItem && inventoryMissingFacts(selectedItem).length ? 'INVENTORY_RECORD_INCOMPLETE' : undefined,
    contextVersion: recordVersion,
    parameters: viewState ? { viewState } : selectedItem ? { inventoryItemId: selectedItem.id } : undefined,
    captureRequests,
    blocks,
    suggestions: [],
    ...(suggestedNextActionCandidates.length ? { suggestedNextActionCandidates } : {}),
  };
}

registerCapabilityHandler('inventory.lookup', async (envelope) => inventoryLookupResult(
  envelope.userId, envelope.propertyId!, envelope.message,
  await loadInventoryViewState(envelope.launchContext?.sourceExecutionId, envelope.userId),
  envelope.launchContext?.entityType === 'INVENTORY_ITEM' ? envelope.launchContext.entityId : null,
));

// ASK_COZY_INLINE_WORKSPACE_FRD Phase 3 write slice: corrections on an exact
// InventoryItem, written through the canonical inventoryService.updateItem.
// Each field maps to one editable field on the confirmation card (DATE, SELECT,
// TEXT, TEXTAREA or MONEY). Only these fields are offered; clearing a value is
// not (a blank is rejected), and room, category and links stay on the
// traditional Inventory page.
type InventoryFieldKind = 'DATE' | 'TEXT' | 'TEXTAREA' | 'SELECT' | 'MONEY';


export const inventoryCategoryLabel = (value: string): string => value === 'HVAC' ? 'HVAC' : value === 'ROOF_EXTERIOR' ? 'Roof & exterior' : value === 'SMART_HOME' ? 'Smart home' : value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');

const INVENTORY_CONDITION_OPTIONS: readonly CorrectionOption[] = [
  { label: 'New', value: 'NEW' }, { label: 'Good', value: 'GOOD' }, { label: 'Fair', value: 'FAIR' },
  { label: 'Poor', value: 'POOR' }, { label: 'Unknown', value: 'UNKNOWN' },
];

const INVENTORY_CATEGORY_OPTIONS: readonly CorrectionOption[] = INVENTORY_CATEGORY_VALUES.map((value) => ({ label: inventoryCategoryLabel(value), value }));

// Sentinel written into the room dropdown to mean "no room" (parallel to INVENTORY_ITEM_CREATE's INVENTORY_NO_ROOM_VALUE
// and HOME_EVENT_CORRECT's HOME_EVENT_LINK_NONE_VALUE) -- an editable field's value is always a non-empty string.
export const INVENTORY_CORRECTION_NO_ROOM_VALUE = 'NONE';
export const INVENTORY_COMPLETE_DETAILS_CAPTURE_KEY = 'INVENTORY_ITEM_COMPLETE_DETAILS';
export const INVENTORY_EDIT_MESSAGE = 'Edit this inventory item.';

export const INVENTORY_CORRECTION_FIELDS = {
  // The homeowner-facing label only (max matches the inventory update validator). It is NOT the item's appliance
  // classification: a rename never reclassifies a classified appliance (InventoryService.updateItem), and the
  // appliance type is corrected through its own governed control, never by editing the name or a raw tag.
  name: { label: 'name', action: 'Rename item', message: 'Rename this inventory item.', kind: 'TEXT' as InventoryFieldKind, max: 120, options: [] as readonly CorrectionOption[] },
  installedOn: { label: 'installed date', action: 'Correct install date', message: 'Correct the install date of this inventory item.', kind: 'DATE' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
  purchasedOn: { label: 'purchase date', action: 'Correct purchase date', message: 'Correct the purchase date of this inventory item.', kind: 'DATE' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
  lastServicedOn: { label: 'last serviced date', action: 'Correct last serviced date', message: 'Correct the last serviced date of this inventory item.', kind: 'DATE' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
  condition: { label: 'condition', action: 'Correct condition', message: 'Correct the condition of this inventory item.', kind: 'SELECT' as InventoryFieldKind, max: 0, options: INVENTORY_CONDITION_OPTIONS },
  brand: { label: 'brand', action: 'Correct brand', message: 'Correct the brand of this inventory item.', kind: 'TEXT' as InventoryFieldKind, max: 80, options: [] as readonly CorrectionOption[] },
  model: { label: 'model', action: 'Correct model', message: 'Correct the model of this inventory item.', kind: 'TEXT' as InventoryFieldKind, max: 80, options: [] as readonly CorrectionOption[] },
  serialNo: { label: 'serial number', action: 'Correct serial number', message: 'Correct the serial number of this inventory item.', kind: 'TEXT' as InventoryFieldKind, max: 120, options: [] as readonly CorrectionOption[] },
  purchaseCostCents: { label: 'purchase cost', action: 'Correct purchase cost', message: 'Correct the purchase cost of this inventory item.', kind: 'MONEY' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
  replacementCostCents: { label: 'replacement cost', action: 'Correct replacement cost', message: 'Correct the replacement cost of this inventory item.', kind: 'MONEY' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
  notes: { label: 'notes', action: 'Correct notes', message: 'Correct the notes of this inventory item.', kind: 'TEXTAREA' as InventoryFieldKind, max: 2000, options: [] as readonly CorrectionOption[] },
  category: { label: 'category', action: 'Correct category', message: 'Correct the category of this inventory item.', kind: 'SELECT' as InventoryFieldKind, max: 0, options: INVENTORY_CATEGORY_OPTIONS },
  // No static option list -- inventoryRoomLinkOptions builds it from the property's own rooms at propose and edit
  // time. Like a home event's room/item link, a raw id means nothing to a homeowner, so this is never
  // message-extracted from free text; the confirmation card's dropdown is the only way to choose a value.
  roomId: { label: 'room', action: 'Correct room', message: 'Correct the room of this inventory item.', kind: 'SELECT' as InventoryFieldKind, max: 0, options: [] as readonly CorrectionOption[] },
} as const;

type InventoryCorrectionField = keyof typeof INVENTORY_CORRECTION_FIELDS;

const INVENTORY_CORRECTION_OUTCOME_BY_FIELD: Readonly<Record<InventoryCorrectionField, string>> = {
  name: 'ADD_NAME', installedOn: 'ADD_INSTALL_DATE', purchasedOn: 'ADD_PURCHASE_DATE', lastServicedOn: 'ADD_LAST_SERVICED_DATE',
  condition: 'ADD_CONDITION', brand: 'ADD_BRAND', model: 'ADD_MODEL', serialNo: 'ADD_SERIAL_NUMBER',
  purchaseCostCents: 'ADD_PURCHASE_COST', replacementCostCents: 'ADD_REPLACEMENT_COST', notes: 'ADD_NOTES',
  category: 'ADD_CATEGORY', roomId: 'ADD_ROOM',
};

const INVENTORY_COMPLETION_FIELDS: readonly InventoryCorrectionField[] = [
  'installedOn', 'purchasedOn', 'lastServicedOn', 'condition', 'brand', 'model',
  'serialNo', 'purchaseCostCents', 'replacementCostCents',
];

function inventoryCompletionFields(item: Record<string, unknown>): InventoryCorrectionField[] {
  return INVENTORY_COMPLETION_FIELDS.filter((field) => {
    const value = item[field];
    return value == null || value === '' || (field === 'condition' && value === 'UNKNOWN');
  });
}

function inventoryCompletionCaptureRequest(item: Record<string, unknown> & { id: string; name: string }, contextVersion: string): AskCaptureRequest {
  const fields = inventoryCompletionFields(item);
  return {
    requirementId: `inventory-complete-${item.id}`,
    captureKey: INVENTORY_COMPLETE_DETAILS_CAPTURE_KEY,
    classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', presentation: 'FORM',
    title: `Complete ${item.name} details`, about: captureAbout(item),
    question: 'Add the missing details you know. Leave optional fields blank when you are not sure.',
    helpText: 'Age is worked out from the purchase date. Warranty and insurance coverage are reviewed separately so linked records and evidence keep their existing safeguards.',
    inputSchema: { type: 'GROUP', fields: fields.map((field) => {
      const meta = INVENTORY_CORRECTION_FIELDS[field];
      const inputSchema = meta.kind === 'DATE'
        ? { type: 'APPROXIMATE_DATE' as const, allowedPrecisions: isItemDateField(field) ? [...KNOWN_PRECISIONS] : ['EXACT_DATE' as const], ...(isItemDateField(field) ? { allowFuture: false } : {}) }
        : meta.kind === 'MONEY'
          ? { type: 'DECIMAL' as const, min: 0, max: MAX_INVENTORY_MONEY_DOLLARS, unit: 'USD' }
          : meta.kind === 'SELECT'
            ? { type: 'SINGLE_SELECT' as const, options: [...meta.options] }
            : { type: 'SHORT_TEXT' as const, maxLength: meta.max };
      return { key: field, label: meta.label.replace(/^./, (letter) => letter.toUpperCase()), required: false, inputSchema };
    }) },
    currentAnswer: Object.fromEntries(fields.map((field) => [field, null])),
    allowNotSure: true, sensitivity: 'STANDARD',
    destinationLabel: `Used to prepare updates to ${item.name}; nothing changes until you confirm`,
    confirmationText: null, expectedContextVersion: contextVersion,
  };
}

/** How exactly a purchase or install date can be given: few people remember the day. */
const KNOWN_PRECISIONS = ['EXACT_DATE', 'MONTH', 'YEAR', 'RANGE'] as const;

type InventoryEditorItem = Record<string, unknown> & {
  id: string;
  propertyId: string;
  name: string;
  category: string;
  roomId?: string | null;
  updatedAt: Date;
};

async function inventoryEditorDescriptor(item: InventoryEditorItem): Promise<RecordEditorDescriptor> {
  const roomOptions = (await inventoryRoomLinkOptions(item.propertyId)).filter((option) => option.value !== INVENTORY_CORRECTION_NO_ROOM_VALUE);
  const fields = (Object.keys(INVENTORY_CORRECTION_FIELDS) as InventoryCorrectionField[]).map((field): RecordEditorField => {
    const meta = INVENTORY_CORRECTION_FIELDS[field];
    const section = ['name', 'category', 'roomId', 'condition'].includes(field) ? 'identity'
      : ['brand', 'model', 'serialNo', 'notes'].includes(field) ? 'details' : 'dates-costs';
    return {
      key: field,
      label: meta.label.replace(/^./, (letter) => letter.toUpperCase()),
      kind: isItemDateField(field) ? 'APPROX_DATE' : meta.kind,
      section,
      required: field === 'name' || field === 'category' || field === 'roomId',
      ...(meta.max ? { maxLength: meta.max } : {}),
      ...(meta.kind === 'SELECT' ? { options: field === 'roomId' ? [noRoomOption(), ...roomOptions] : meta.options } : {}),
    };
  });
  const original = Object.fromEntries(fields.map((field) => {
    const key = field.key as InventoryCorrectionField;
    const value = key === 'roomId' ? (item.roomId ? String(item.roomId) : INVENTORY_CORRECTION_NO_ROOM_VALUE) : isItemDateField(key) ? itemDateText(item, key) : inventoryFieldCurrent(item, key) ?? '';
    return [key, value];
  }));
  return {
    recordLabel: item.name,
    sections: [
      { id: 'identity', title: 'Item and location' },
      { id: 'details', title: 'Product details' },
      { id: 'dates-costs', title: 'Dates and costs' },
    ],
    fields,
    original,
    version: inventoryItemContextVersion(item),
  };
}

async function inventoryEditCaptureRequest(item: InventoryEditorItem, entered?: Record<string, string>, errors?: Record<string, string>): Promise<AskCaptureRequest> {
  const descriptor = await inventoryEditorDescriptor(item);
  return {
    requirementId: `inventory-edit-${item.id}`, captureKey: INVENTORY_COMPLETE_DETAILS_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'KNOWN',
    title: `Edit ${item.name}`, about: captureAbout(item), question: 'Change any details that need updating.',
    helpText: 'Update several fields together. You will review only what changed before anything is saved.',
    inputSchema: editorToGroupSchema(descriptor), currentAnswer: entered ?? descriptor.original,
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: `Used to prepare updates to ${item.name}; nothing changes until you confirm`, confirmationText: null,
    expectedContextVersion: descriptor.version, presentation: 'FORM',
    editor: {
      recordLabel: descriptor.recordLabel, sections: descriptor.sections.map((section) => ({ ...section })),
      fields: descriptor.fields.map((field) => ({ ...field, options: field.options?.map((option) => ({ ...option })) })),
      original: { ...descriptor.original }, saveLabel: 'Continue to review', ...(errors && Object.keys(errors).length ? { errors } : {}),
    },
  };
}

export async function inventoryEditResult(userId: string, propertyId: string, itemId: string, answer?: unknown, sourceExecutionId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) return { status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED', blocks: [{ type: 'SUMMARY', id: 'inventory-edit-permission', title: 'A contributor or owner can edit this item', body: 'Your role can view inventory details but cannot change them.', tone: 'CAUTION', actions: [] }], suggestions: [] };
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId } });
  if (!item) return { status: 'BLOCKED', reasonCode: 'INVENTORY_ITEM_NOT_FOUND', blocks: [{ type: 'SUMMARY', id: 'inventory-edit-missing', title: 'This inventory item is no longer available', body: 'Show your home inventory and choose another item.', tone: 'CAUTION', actions: [] }], suggestions: [] };
  const descriptor = await inventoryEditorDescriptor(item as unknown as Record<string, unknown> & typeof item);
  const editorBlock = { type: 'SUMMARY' as const, id: 'inventory-edit-input', title: `Edit ${item.name}`, body: 'Nothing has been saved. Change everything you need, then review only what changed.', tone: 'DEFAULT' as const, actions: [] };
  if (!answer) return { status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_ITEM_EDIT_INPUT_REQUIRED', contextVersion: descriptor.version, parameters: { inventoryCompletionItemId: item.id, inventoryEditAll: true, sourceExecutionId: sourceExecutionId ?? null }, blocks: [editorBlock], captureRequests: [await inventoryEditCaptureRequest(item as unknown as Record<string, unknown> & typeof item)], suggestions: [] };
  const { values, errors } = readEditorAnswer(descriptor.fields, answer, descriptor.original);
  for (const field of descriptor.fields) {
    const value = values[field.key] ?? '';
    if (!value || errors[field.key]) continue;
    const problem = await inventoryFieldValueError(propertyId, field.key as InventoryCorrectionField, value);
    if (problem) errors[field.key] = problem;
  }
  // The category and the room together, as the writer will judge them: said on the room now, not as a failure after the review.
  if (!errors.category && !errors.roomId && ROOM_REQUIRED_CATEGORIES.has(values.category ?? '') && (!values.roomId || values.roomId === INVENTORY_CORRECTION_NO_ROOM_VALUE)) {
    errors.roomId = ROOM_NEEDED;
  }
  if (Object.keys(errors).length) return { status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_ITEM_EDIT_INVALID', contextVersion: descriptor.version, parameters: { inventoryCompletionItemId: item.id, inventoryEditAll: true, sourceExecutionId: sourceExecutionId ?? null }, blocks: [{ ...editorBlock, id: 'inventory-edit-invalid', title: 'Check the highlighted fields', body: 'Nothing has been saved. Fix the highlighted fields, then review again.', tone: 'CAUTION' }], captureRequests: [await inventoryEditCaptureRequest(item as unknown as Record<string, unknown> & typeof item, values, errors)], suggestions: [] };
  const changes = diffEditorValues(descriptor.fields, descriptor.original, values);
  if (!changes.length) return { status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_ITEM_EDIT_NO_CHANGES', contextVersion: descriptor.version, parameters: { inventoryCompletionItemId: item.id, inventoryEditAll: true, sourceExecutionId: sourceExecutionId ?? null }, blocks: [{ ...editorBlock, id: 'inventory-edit-no-changes', title: 'Nothing has changed', body: 'These details match the recorded item. Change a field to review an update.' }], captureRequests: [await inventoryEditCaptureRequest(item as unknown as Record<string, unknown> & typeof item, values)], suggestions: [] };
  const corrections = changes.map((change) => ({ field: change.key as InventoryCorrectionField, value: values[change.key] || null }));
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_ITEM_EDIT_CONFIRMATION_REQUIRED', contextVersion: descriptor.version,
    parameters: { inventoryCompletion: { itemId: item.id, corrections }, inventoryCorrectionContextVersion: descriptor.version, sourceExecutionId: sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inventory-edit-review', title: `Review ${changes.length === 1 ? 'this change' : `these ${changes.length} changes`}`, body: 'No inventory record has changed yet. Only what you changed is listed.', tone: 'DEFAULT', actions: [] }],
    confirmation: { confirmationId: `inventory-edit-${item.id}-1`, version: 1, title: `Save ${changes.length === 1 ? '1 change' : `${changes.length} changes`} to ${item.name}?`, description: 'This updates the item in your home record.', fields: [{ label: 'Item', value: item.name }, ...changes.map((change) => ({ label: change.label, value: isItemDateField(change.key) ? `${itemDateWords(descriptor.original[change.key])} → ${itemDateWords(values[change.key])}` : `${change.before} → ${change.after}` }))], editableFields: [], confirmLabel: 'Save changes', consentText: 'I authorize these changes to the shared home inventory record.', expiresAt: expiresAt.toISOString() },
    captureRequests: [await inventoryEditCaptureRequest(item as unknown as Record<string, unknown> & typeof item, values)], suggestions: [],
  };
}

export async function inventoryCompleteDetailsResult(userId: string, propertyId: string, itemId: string, answer?: Record<string, unknown>, sourceExecutionId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) return { status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED', blocks: [{ type: 'SUMMARY', id: 'inventory-complete-permission', title: 'A contributor or owner can update this item', body: 'Your role can view inventory details but cannot change them.', tone: 'CAUTION', actions: [] }], suggestions: [] };
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId } });
  if (!item) return { status: 'BLOCKED', reasonCode: 'INVENTORY_ITEM_NOT_FOUND', blocks: [{ type: 'SUMMARY', id: 'inventory-complete-missing', title: 'This inventory item is no longer available', body: 'Show your home inventory and choose another item.', tone: 'CAUTION', actions: [] }], suggestions: [] };
  const contextVersion = inventoryItemContextVersion(item);
  const missing = inventoryCompletionFields(item as unknown as Record<string, unknown>);
  if (!answer) {
    if (!missing.length) return { status: 'COMPLETED', reasonCode: 'INVENTORY_ITEM_DETAILS_COMPLETE', contextVersion, blocks: [{ type: 'SUMMARY', id: 'inventory-details-complete', title: `${item.name} has no missing item details`, body: 'You can still review warranty or insurance coverage separately.', tone: 'DEFAULT', actions: [] }], suggestions: [] };
    return { status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_ITEM_COMPLETE_DETAILS_REQUIRED', contextVersion, parameters: { inventoryCompletionItemId: item.id, sourceExecutionId: sourceExecutionId ?? null }, blocks: [{ type: 'SUMMARY', id: 'inventory-complete-details', title: `Complete ${item.name} details`, body: 'Enter the missing information you know in one form. Nothing changes until you review and confirm.', tone: 'DEFAULT', actions: [] }], captureRequests: [inventoryCompletionCaptureRequest(item as unknown as Record<string, unknown> & { id: string; name: string }, contextVersion)], suggestions: [] };
  }
  const corrections: Array<{ field: InventoryCorrectionField; value: string }> = [];
  for (const field of missing) {
    const raw = answer[field];
    if (raw == null || raw === '') continue;
    let value: string;
    if (isItemDateField(field)) value = itemDateFromAnswer(raw);
    else if (INVENTORY_CORRECTION_FIELDS[field].kind === 'DATE' && typeof raw === 'object' && !Array.isArray(raw)) value = String((raw as { value?: unknown }).value ?? '');
    else value = String(raw);
    if (!value) continue;
    const invalid = await inventoryFieldValueError(propertyId, field, value);
    if (invalid) throw Object.assign(new Error(`${INVENTORY_CORRECTION_FIELDS[field].label}: ${invalid}`), { code: 'ASK_CAPTURE_VALIDATION_ERROR' });
    corrections.push({ field, value: inventoryFieldNormalized(field, value) });
  }
  if (!corrections.length) throw Object.assign(new Error('Add at least one detail, or close the form for now.'), { code: 'ASK_CAPTURE_VALIDATION_ERROR' });
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_ITEM_COMPLETE_DETAILS_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inventoryCompletion: { itemId: item.id, corrections }, inventoryCorrectionContextVersion: contextVersion, sourceExecutionId: sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inventory-complete-review', title: `Review ${item.name} details`, body: 'Confirm these updates together. Coverage remains a separate linked-record review.', tone: 'DEFAULT', actions: [] }],
    confirmation: { confirmationId: `inventory-complete-${item.id}-1`, version: 1, title: `Save ${item.name} details?`, description: 'This updates the item in your inventory and refreshes related analyses.', fields: [{ label: 'Item', value: item.name }, ...corrections.map(({ field, value }) => ({ label: INVENTORY_CORRECTION_FIELDS[field].label, value: inventoryFieldDisplay(field, value) }))], editableFields: [], confirmLabel: 'Save details', consentText: 'I authorize these updates to the shared home inventory record.', expiresAt: expiresAt.toISOString() },
    suggestions: [],
  };
}

const MAX_INVENTORY_MONEY_DOLLARS = 10_000_000;

export const INVENTORY_ROOM_LINK_FIELD: InventoryCorrectionField = 'roomId';

// Cost fields are checked before the date fields: "purchase cost" and "purchase date" share a word.
/**
 * Which field a correction targets. A selected Suggested Next Action names its field through the registered outcome, so the message is
 * not re-read at all (an item whose own name contains "room" or "brand" can no longer redirect the correction); free text is only
 * parsed when there is no outcome.
 */
export function inventoryCorrectionFieldFor(message: string, outcomeKey?: string | null): InventoryCorrectionField | null {
  const outcomeField = correctionFieldForOutcome('INVENTORY_ITEM_CORRECT', outcomeKey);
  if (outcomeField && outcomeField in INVENTORY_CORRECTION_FIELDS) return outcomeField as InventoryCorrectionField;
  return inventoryCorrectionField(message);
}

function inventoryCorrectionField(message: string): InventoryCorrectionField | null {
  // "rename" is unambiguous. The bare noun "name" is checked last because an item's own title can contain it.
  if (/\brename\b/i.test(message)) return 'name';
  if (/\b(?:move|relocate)\b.{0,80}\b(?:to|into)\b/i.test(message) || /\bput\b.{0,80}\b(?:upstairs|downstairs)\b/i.test(message)) return 'roomId';
  if (/\breplacement\b.{0,12}\b(?:cost|price|value)\b/i.test(message)) return 'replacementCostCents';
  if (/\b(?:purchase[d]?|bought)\b.{0,12}\b(?:cost|price|amount)\b/i.test(message)) return 'purchaseCostCents';
  if (/\binstall(?:ed|ation)?\b|\bput in\b/i.test(message)) return 'installedOn';
  if (/\bpurchase[d]?\b/i.test(message)) return 'purchasedOn';
  if (/\b(?:last[- ]serviced|service[d]?)\b/i.test(message)) return 'lastServicedOn';
  if (/\bcondition\b/i.test(message)) return 'condition';
  if (/\bcategory\b/i.test(message)) return 'category';
  if (/\broom\b/i.test(message)) return 'roomId';
  if (/\b(?:brand|manufacturer)\b/i.test(message)) return 'brand';
  if (/\bserial\b/i.test(message)) return 'serialNo';
  if (/\bmodel\b/i.test(message)) return 'model';
  if (/\bnotes?\b/i.test(message)) return 'notes';
  if (/\bname\b/i.test(message)) return 'name';
  return null;
}

// The value currently recorded for a field, in the same canonical string form the confirmation card edits.
export function inventoryFieldCurrent(item: object, field: InventoryCorrectionField): string | null {
  const raw = (item as Record<string, unknown>)[field];
  const kind = INVENTORY_CORRECTION_FIELDS[field].kind;
  if (kind === 'DATE') return inventoryDateValue(raw as Date | string | null | undefined);
  if (kind === 'MONEY') return typeof raw === 'number' ? (raw / 100).toFixed(2) : null;
  return typeof raw === 'string' && raw.trim() ? raw : null;
}

// Returns a homeowner-facing reason the value is unusable, else null. Async (unlike the other fields) only for the
// room link, which must be re-verified against live, property-scoped data -- a static option list cannot tell a
// stale or cross-property id from a real one.
export async function inventoryFieldValueError(propertyId: string, field: InventoryCorrectionField, value: unknown): Promise<string | null> {
  const meta = INVENTORY_CORRECTION_FIELDS[field];
  if (field === INVENTORY_ROOM_LINK_FIELD) {
    if (value === INVENTORY_CORRECTION_NO_ROOM_VALUE) return null;
    if (typeof value !== 'string' || !value.trim()) return 'Choose a room, or "No room".';
    const found = await prisma.inventoryRoom.findFirst({ where: { id: value, propertyId }, select: { id: true } });
    return found ? null : 'That room is not in this home. Choose a recorded room, or "No room".';
  }
  if (typeof value !== 'string' || !value.trim()) return `Enter the corrected ${meta.label} before confirming.`;
  const text = value.trim();
  if (isItemDateField(field) && isItemDateText(text)) return itemDateError(text);
  if (meta.kind === 'DATE') return isValidDateEditInput(text) ? null : 'Enter a valid date.';
  if (meta.kind === 'SELECT') return meta.options.some((option) => option.value === text) ? null : `Choose one of the listed ${meta.label} values.`;
  if (meta.kind === 'MONEY') {
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return 'Enter an amount in dollars, such as 850 or 850.50.';
    return Number(text) > MAX_INVENTORY_MONEY_DOLLARS ? 'Enter an amount of $10,000,000 or less.' : null;
  }
  return text.length <= meta.max ? null : `Use at most ${meta.max} characters.`;
}

// The property's own rooms, as SELECT options for the room link, with a leading "No room" entry -- capped like
// every other inline room picker in this file.
/** The one recorded room named after "to"/"into" in a move request, or null. */
export function statedDestinationRoomId(message: string, options: readonly CorrectionOption[]): string | null {
  const destination = message.match(/\b(?:to|into)\s+(?:the\s+|my\s+|our\s+)?(.+?)\s*[.!?]?\s*$/i)?.[1];
  if (!destination) return null;
  const matches = options.filter((option) => option.value !== INVENTORY_CORRECTION_NO_ROOM_VALUE && roomNameMatches(option.label, destination));
  return matches.length === 1 ? String(matches[0].value) : null;
}

const ROOM_NEEDED = 'Appliances and belongings need a room. Choose where it is.';
/** "No room" is a choice only for what may be recorded without one: a client leaves it out for these categories. */
const noRoomOption = () => ({ label: 'No room (whole home)', value: INVENTORY_CORRECTION_NO_ROOM_VALUE, notFor: { field: 'category', values: [...ROOM_REQUIRED_CATEGORIES], why: ROOM_NEEDED } });

/** `category`: of the item being changed. One that needs a room is not offered "No room", which could only be refused. */
export async function inventoryRoomLinkOptions(propertyId: string, category?: string | null): Promise<CorrectionOption[]> {
  const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } });
  return [...(category && ROOM_REQUIRED_CATEGORIES.has(category) ? [] : [{ label: 'No room (whole home)', value: INVENTORY_CORRECTION_NO_ROOM_VALUE }]), ...rooms.map((room) => ({ label: room.name, value: room.id }))];
}

// Why this item cannot take this category/room correction (the same combined-state rules inventoryService.updateItem
// itself enforces), or null. Pre-checked before offering or accepting a value so a doomed confirmation is never
// shown, and re-checked at confirm against live data as the writer's own defense in depth.
export function inventoryCorrectionCombinedBlocker(item: { name: string; category: string; roomId: string | null }, field: InventoryCorrectionField, normalized: string): string | null {
  // A new name is subject to the same water-heater rule updateItem enforces for an appliance.
  if (field === 'name') {
    return String(item.category) === 'APPLIANCE' && isWaterHeaterInventoryName(normalized)
      ? 'A water heater is a plumbing system, so it cannot be an appliance. Correct the category to Plumbing first.'
      : null;
  }
  if (field !== 'category' && field !== INVENTORY_ROOM_LINK_FIELD) return null;
  const nextCategory = field === 'category' ? normalized : item.category;
  const nextRoomId = field === INVENTORY_ROOM_LINK_FIELD ? (normalized === INVENTORY_CORRECTION_NO_ROOM_VALUE ? null : normalized) : item.roomId;
  if (String(nextCategory) === 'APPLIANCE' && isWaterHeaterInventoryName(item.name)) return 'Water heaters are plumbing systems. Choose the Plumbing category instead.';
  if (ROOM_REQUIRED_CATEGORIES.has(String(nextCategory)) && !nextRoomId) return 'Appliances and belongings need a room. Correct the room first, or choose a category that does not require one.';
  return null;
}

/**
 * Rename-specific rule that needs live data: an appliance with NO classification yet is classified from its name
 * the first time it is edited, and that classification may not duplicate another item's (one major appliance of
 * each type per home). A classified appliance keeps its type on rename, so it can never hit this. Mirrors the
 * writer's own rule so a doomed confirmation is never shown and the writer's 409 is never the homeowner's first
 * word about it.
 */
export async function inventoryNameClassificationBlocker(
  propertyId: string,
  item: { id: string; category: string; tags?: readonly string[] | null; sourceHash?: string | null },
  normalizedName: string,
): Promise<string | null> {
  if (String(item.category) !== 'APPLIANCE') return null;
  if (classifiedApplianceType(item)) return null;
  const inferred = inferMajorApplianceType(normalizedName);
  if (!inferred) return null;
  const owner = await prisma.inventoryItem.findFirst({
    where: { propertyId, sourceHash: `${PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX}${inferred}` },
    select: { id: true },
  });
  return owner && owner.id !== item.id ? `A ${formatMajorApplianceType(inferred).toLowerCase()} already exists for this property.` : null;
}

/** Every reason a correction cannot be applied to this item right now: the pure combined-state rules, then the live-data ones. */
export async function inventoryCorrectionBlocker(
  propertyId: string,
  item: { id: string; name: string; category: string; roomId: string | null; tags?: readonly string[] | null; sourceHash?: string | null },
  field: InventoryCorrectionField,
  normalized: string,
): Promise<string | null> {
  return inventoryCorrectionCombinedBlocker(item, field, normalized)
    ?? (field === 'name' ? await inventoryNameClassificationBlocker(propertyId, item, normalized) : null);
}

export function inventoryFieldNormalized(field: InventoryCorrectionField, value: string): string {
  const text = value.trim();
  return INVENTORY_CORRECTION_FIELDS[field].kind === 'MONEY' ? Number(text).toFixed(2) : text;
}

export function inventoryFieldPatch(field: InventoryCorrectionField, normalized: string): Record<string, unknown> {
  if (INVENTORY_CORRECTION_FIELDS[field].kind === 'MONEY') return { [field]: Math.round(Number(normalized) * 100) };
  if (field === INVENTORY_ROOM_LINK_FIELD) return { roomId: normalized === INVENTORY_CORRECTION_NO_ROOM_VALUE ? null : normalized };
  if (isItemDateField(field) && isItemDateText(normalized)) return itemDatePatch(field, normalized);
  return { [field]: normalized };
}

export function approximateInventorySeason(message: string): { value: string; datePrecision: 'RANGE'; dateRangeEnd: string; label: string } | null {
  const match = message.match(/\b(?:around\s+)?(spring|summer|fall|autumn|winter)\s+(19\d{2}|20\d{2})\b/i);
  if (!match) return null;
  const season = match[1].toLowerCase() === 'autumn' ? 'fall' : match[1].toLowerCase();
  const year = Number(match[2]);
  const ranges: Record<string, [string, string]> = {
    spring: [`${year}-03-01`, `${year}-05-31`], summer: [`${year}-06-01`, `${year}-08-31`],
    fall: [`${year}-09-01`, `${year}-11-30`], winter: [`${year}-12-01`, `${year + 1}-02-${(year + 1) % 4 === 0 ? '29' : '28'}`],
  };
  return { value: ranges[season][0], datePrecision: 'RANGE', dateRangeEnd: ranges[season][1], label: `${season[0].toUpperCase()}${season.slice(1)} ${year}` };
}

// `dynamicOptions` is only ever passed for the room link (its option list is the property's live rooms, not a
// static one); every other field resolves its label from its own static `meta.options`.
export function inventoryFieldDisplay(field: InventoryCorrectionField, value: string | null, dynamicOptions?: readonly CorrectionOption[]): string {
  if (!value) return 'Not recorded';
  const meta = INVENTORY_CORRECTION_FIELDS[field];
  if (meta.kind === 'MONEY') return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (meta.kind === 'SELECT') return (dynamicOptions ?? meta.options).find((option) => option.value === value)?.label ?? value;
  if (isItemDateField(field) && isItemDateText(value)) return itemDateWords(value);
  return value;
}

function inventoryDateValue(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

// Defined in a leaf module so the Suggested Next Action entity validator can compute the same version without importing this handler.
export { inventoryItemContextVersion };

// Item actions offered from the inline inventory detail. Contributor-and-up
// only -- a VIEWER never receives a control implying the write will be accepted.
export function inventoryCorrectionItemActions(canManage: boolean) {
  if (!canManage) return undefined;
  return [
    { id: 'edit-inventory-item', label: 'Edit item', message: INVENTORY_EDIT_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_CORRECT' },
    { id: 'inventory-item-documents', label: 'Documents', message: ITEM_DOCUMENTS_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_CORRECT' },
    { id: 'delete-inventory-item', label: 'Delete item', message: INVENTORY_DELETE_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_CORRECT' },
  ];
}

/**
 * The incomplete-record continuation keeps one direct entry into the full editor. Documents use the detail's evidence
 * control; coverage evidence remains a disclosed traditional-inventory boundary.
 */
export function inventoryMissingCorrectionActions(
  item: {
    brand?: string | null; manufacturer?: string | null; model?: string | null; modelNumber?: string | null;
    serialNo?: string | null; serialNumber?: string | null; purchasedOn?: Date | string | null;
    linkedWarranties?: readonly unknown[]; insurancePolicyId?: string | null; coverageEvidenceStatus?: string | null;
  },
  canManage: boolean,
) {
  if (!canManage) return undefined;
  const hasMissingFields = missingCorrectableFields(item).length > 0;
  const coverageUnknown = !item.linkedWarranties?.length && !item.insurancePolicyId && (!item.coverageEvidenceStatus || item.coverageEvidenceStatus === 'UNKNOWN');
  return [
    ...(hasMissingFields ? [{
      id: 'complete-missing-details', label: 'Add missing details',
      message: 'Complete the missing details for this inventory item.',
      style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_CORRECT' as const,
    }] : []),
    ...(coverageUnknown ? [{
      id: 'review-coverage-information', label: 'Review coverage information',
      message: 'Review the coverage information for this inventory item.',
      style: 'SECONDARY' as const, interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'COVERAGE_GAPS' as const,
    }] : []),
  ];
}

/**
 * Typed next-action candidates for the details an inventory item is still missing (plan §5.1.3). Only fields that are both missing and
 * supported by the canonical correction command are offered, in a fixed order, capped at `limit`. Each carries the exact item and the
 * registered ADD_* outcome, so selecting it reaches the correction for that item and field without re-reading the label.
 */
export function inventoryMissingDetailCandidates(
  item: { id: string; name: string; updatedAt?: Date; brand?: string | null; manufacturer?: string | null; model?: string | null; modelNumber?: string | null; serialNo?: string | null; serialNumber?: string | null; purchasedOn?: Date | string | null },
  context: { propertyId: string; sourceOperationId: string | null; limit?: number },
): SuggestedNextActionCandidate[] {
  const OUTCOME_KEYS = { purchasedOn: 'ADD_PURCHASE_DATE', brand: 'ADD_BRAND', model: 'ADD_MODEL', serialNo: 'ADD_SERIAL_NUMBER' } as const;
  const missing: Array<{ field: InventoryCorrectionField; outcomeKey: string }> = missingCorrectableFields(item).map((field) => ({ field, outcomeKey: OUTCOME_KEYS[field] }));
  const shortName = item.name.length > 40 ? `${item.name.slice(0, 39)}…` : item.name;
  return missing.slice(0, context.limit ?? 3).map(({ field, outcomeKey }) => ({
    source: 'MISSING_DETAIL' as const,
    sourceOperationId: context.sourceOperationId,
    label: `Add the ${INVENTORY_CORRECTION_FIELDS[field].label} of ${shortName}`,
    message: `Correct the ${INVENTORY_CORRECTION_FIELDS[field].label} of inventory item "${item.name}".`,
    operationId: 'INVENTORY_ITEM_CORRECT',
    interactionType: 'MUTATE_RECORD' as const,
    outcomeKey,
    entityContext: { propertyId: context.propertyId, entityType: 'INVENTORY_ITEM', entityId: item.id, contextVersion: item.updatedAt ? inventoryItemContextVersion({ id: item.id, updatedAt: item.updatedAt }) : null },
    tier: 'RECORD_ACTION' as const,
    requiredFacts: [],
    reasonCodes: ['FIELD_INCOMPLETE'],
    signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, currentResultOwnership: true },
    traits: { ...DEFAULT_CANDIDATE_TRAITS },
  }));
}

/**
 * Typed next-action candidate for a room that was just added or corrected: add an item to that exact room. Selecting it reaches
 * `inventory.create` with the room as the launch entity, which preselects it in the add form. Rooms have no other fact worth
 * prompting for (floor level is cosmetic), so this is the only chip a room receipt offers.
 */
export function roomAddItemCandidates(
  room: { id: string; name: string; updatedAt?: Date },
  context: { propertyId: string; sourceOperationId: string | null },
): SuggestedNextActionCandidate[] {
  const shortName = room.name.length > 40 ? `${room.name.slice(0, 39)}…` : room.name;
  return [{
    source: 'OPERATION_RESULT' as const,
    sourceOperationId: context.sourceOperationId,
    label: `Add an item to ${shortName}`,
    message: INVENTORY_ADD_MESSAGE,
    operationId: 'INVENTORY_ITEM_CREATE',
    interactionType: 'START_WORKFLOW' as const,
    outcomeKey: 'ADD_ITEM_TO_ROOM',
    entityContext: { propertyId: context.propertyId, entityType: 'INVENTORY_ROOM', entityId: room.id, contextVersion: room.updatedAt ? roomContextVersion({ id: room.id, updatedAt: room.updatedAt }) : null },
    tier: 'DISCOVERY' as const,
    requiredFacts: [],
    reasonCodes: ['ROOM_FOLLOW_UP'],
    signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, currentResultOwnership: true },
    traits: { ...DEFAULT_CANDIDATE_TRAITS },
  }];
}

export function inventoryCorrectionConfirmation(item: { id: string; name: string }, field: InventoryCorrectionField, current: string | null, proposed: string | null, version: number, expiresAt: Date, dynamicOptions?: readonly CorrectionOption[]) {
  const meta = INVENTORY_CORRECTION_FIELDS[field];
  return {
    confirmationId: `inventory-correct-${item.id}-${version}`, version, title: `Correct ${meta.label} for ${item.name}?`,
    description: 'This updates your inventory record and refreshes related coverage and repair-or-replace analysis.',
    fields: [{ label: 'Item', value: item.name }, { label: 'Field', value: meta.label }, { label: 'Current value', value: inventoryFieldDisplay(field, current, dynamicOptions) }],
    editableFields: [{
      key: 'value', label: `Corrected ${meta.label}`, type: meta.kind, value: proposed ?? '',
      ...(meta.kind === 'SELECT' ? { options: [...(dynamicOptions ?? meta.options)] } : {}),
    }],
    confirmLabel: `Save ${meta.label}`, consentText: 'I authorize this correction to the shared home inventory record.', expiresAt: expiresAt.toISOString(),
  };
}

/**
 * "Move the wine cooler to the Laundry": Ask records where items are; it does not move them. Browser run 2026-12-16: the reply said "use the
 * governed correction flow" and its button was removed by the answer check. Now the item and the destination are resolved from the words used,
 * and one button opens the recorded-room review with both already filled in.
 */

/** The fact a "where is my …" or "when did I buy my …" question asks for, said before the item's details. Null for any other question. */
export function itemLeadFact(item: { name: string; room?: { name: string } | null; purchasedOn: Date | null }, message: string, now: Date = new Date()): { title: string; sentence: string } | null {
  if (/^\s*where(?:'s|’s| is| are)\b|\bwhich room\b|\bwhere(?:'d| did)\s+(?:we|i)\s+(?:put|keep|store)\b/i.test(message)) {
    return item.room?.name
      ? { title: `${item.name} is in the ${item.room.name}`, sentence: `${item.name} is recorded in the ${item.room.name}. ` }
      : { title: `${item.name} has no room recorded`, sentence: `${item.name} is recorded for the whole home, not a room. ` };
  }
  if (/\bwhen did (?:i|we) (?:buy|purchase|get)\b|\bhow long ago did (?:i|we) (?:buy|purchase|get)\b/i.test(message)) {
    if (!item.purchasedOn) return { title: `No purchase date is recorded for ${item.name}`, sentence: `${item.name} has no purchase date recorded. ` };
    const years = Math.floor((now.getTime() - item.purchasedOn.getTime()) / (365.25 * 86_400_000));
    const when = itemDateWords(itemDateText(item, 'purchasedOn'));
    const exact = itemDateText(item, 'purchasedOn').startsWith('EXACT_DATE');
    return { title: `You bought ${item.name} ${exact ? 'on' : itemDateText(item, 'purchasedOn').startsWith('RANGE') ? 'between' : 'in'} ${when}`, sentence: `${item.name} was purchased ${when}${years >= 1 ? `, about ${years} ${years === 1 ? 'year' : 'years'} ago` : ''}. ` };
  }
  return null;
}

async function inventoryMoveResult(propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const items = await inventoryService.listItems(propertyId, {});
  const rows = items.map((item) => ({ ...item, title: item.name }));
  const itemWords = message.replace(/^\s*(?:please\s+)?(?:move|relocate)\s+(?:the\s+|my\s+|our\s+)?/i, '').replace(/\s+(?:to|into)\s+.*$/i, '').trim();
  const named = itemWords ? rowsNamedBy(rows, itemWords) : [];
  const item = exactEntityMatch(rows, message, launchContext) ?? (named.length === 1 ? named[0] : null);
  const options = await inventoryRoomLinkOptions(propertyId);
  const roomId = statedDestinationRoomId(message, options);
  const room = roomId ? options.find((option) => String(option.value) === roomId)?.label ?? null : null;
  const title = item ? `Update where ${item.name} is recorded${room ? ` to the ${room}` : ''}?` : 'Which item should have its recorded room updated?';
  const body = item
    ? `I can update where ${item.name} is recorded${item.room?.name ? `; it is currently saved in the ${item.room.name}` : '; it currently has no room saved'}${room ? `, and you asked to record it in the ${room}` : ''}. Review the recorded-room change below. Nothing has changed yet.`
    : 'I can update an item’s recorded room. Name the item as it appears in your home record and the room where it belongs. Nothing has changed yet.';
  return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: 'INVENTORY_PHYSICAL_MOVE_UNAVAILABLE',
    blocks: [{
      type: 'SUMMARY', id: 'inventory-room-correction-next-step', title, body, tone: 'DEFAULT',
      actions: item
        ? [{ id: 'correct-inventory-room', label: room ? `Update recorded room to ${room}`.slice(0, 80) : 'Update the recorded room', message: `Correct the room of ${item.name}${room ? ` to ${room}` : ''}.`, operationId: 'INVENTORY_ITEM_CORRECT', interactionType: 'START_WORKFLOW', style: 'PRIMARY', entityType: 'INVENTORY_ITEM', entityId: item.id }]
        : [inventoryShowAllAction()],
    }],
    suggestions: [],
  };
}

async function inventoryItemCorrectResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  if (/^\s*(?:please\s+)?(?:move|relocate)\b/i.test(message)) return inventoryMoveResult(propertyId, message, launchContext);
  if (isInventoryDeleteMessage(message)) return inventoryDeleteResult(userId, propertyId, launchContext, message);
  if (isItemDocumentsMessage(message)) return itemDocumentsResult(userId, propertyId, launchContext);
  const items = await inventoryService.listItems(propertyId, {});
  // A selected suggestion's item is authoritative: gone or changed since it was offered means stale, never a title match.
  const typedTarget = resolveTypedActionTarget(items, launchContext, {
    entityType: 'INVENTORY_ITEM', outcomeRegistered: Boolean(correctionFieldForOutcome('INVENTORY_ITEM_CORRECT', launchContext?.outcomeKey)), versionOf: inventoryItemContextVersion,
  });
  if (typedTarget.kind === 'STALE') return staleSuggestedActionResult({ propertyId, item: items.find((candidate) => candidate.id === launchContext?.entityId), sourceOperationId: 'INVENTORY_ITEM_CORRECT' });
  const itemRows = items.map((item) => ({ ...item, title: item.name }));
  const alias = findSpecificInventoryAlias(message);
  const aliasMatches = alias ? itemRows.filter((item) => alias.terms.some((term) => containsWholeWord(inventoryItemSearchText(item), term))) : [];
  const selected = typedTarget.kind === 'TARGET' ? typedTarget.row : exactEntityMatch(itemRows, message, launchContext) ?? (aliasMatches.length === 1 ? aliasMatches[0] : null);
  if (!selected) {
    const candidates = aliasMatches.length > 1 ? aliasMatches : items;
    const humanCategory = (cat: string) => INVENTORY_CATEGORY_LABELS[cat as InventoryCategoryFilter] ?? cat.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
    const sections = [{ id: 'items', title: aliasMatches.length > 1 ? 'Matching items' : 'Inventory items', count: candidates.length, items: candidates.slice(0, 20).map((item) => ({
      id: item.id, title: item.name, entityType: 'INVENTORY_ITEM' as const, description: null,
      meta: [item.room?.name, humanCategory(item.category)].filter((value): value is string => Boolean(value)), status: item.condition, href: null,
      actions: [{
        id: 'select-inventory-item-correct',
        label: 'Correct this item',
        interactionType: 'MUTATE_RECORD' as const,
        message,
        operationId: 'INVENTORY_ITEM_CORRECT' as const,
        style: 'PRIMARY' as const,
      }],
    })) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'INVENTORY_ITEM_TARGET_REQUIRED',
      ...durableFreeTextClarification('INVENTORY_ITEM_CORRECT', aliasMatches.length > 1 ? `More than one item matches. Which one should Ask correct?` : 'Which inventory item should Ask correct? Use its exact name.'),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'inventory-entity-selection', title: 'Choose the item to correct',
        description: aliasMatches.length > 1 ? 'Select the matching item below, or use its exact name in your next message; nothing has changed.' : 'Select an item below or use its exact name in your next message; nothing has changed.',
        sections,
        collection: collectionDescriptor({ sourceTotal: candidates.length, fetchedCount: candidates.length, sections, nextPageAvailable: false }),
        actions: [],
      }],
      suggestions: [],
    };
  }
  const field = inventoryCorrectionFieldFor(message, launchContext?.outcomeKey);
  if (!field) {
    if (message.trim() === INVENTORY_EDIT_MESSAGE) {
      return inventoryEditResult(userId, propertyId, selected.id, undefined, launchContext?.sourceExecutionId);
    }
    if (/\b(?:complete|add|update|fill in)\b.{0,35}\bmissing details\b/i.test(message)) {
      return inventoryCompleteDetailsResult(userId, propertyId, selected.id, undefined, launchContext?.sourceExecutionId);
    }
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'INVENTORY_CORRECTION_FIELD_REQUIRED',
      ...durableFreeTextClarification('INVENTORY_ITEM_CORRECT', `Which detail should change for ${selected.name}? Ask can correct its name, dates, condition, brand, model, serial number, costs, notes, room, or category.`),
      blocks: [{ type: 'SUMMARY', id: 'inventory-correct-field', title: `Which detail should change for ${selected.name}?`, body: 'Say which one: name, install date, purchase date, last serviced date, condition, brand, model, serial number, purchase cost, replacement cost, or notes. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const current = inventoryFieldCurrent(selected, field);
  const isRoomLink = field === INVENTORY_ROOM_LINK_FIELD;
  const dynamicOptions = isRoomLink ? await inventoryRoomLinkOptions(propertyId, String(selected.category)) : undefined;
  if (isRoomLink && /\b(?:upstairs|downstairs)\b/i.test(message)) {
    const floorWord = /\bdownstairs\b/i.test(message) ? 'downstairs' : 'upstairs';
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'INVENTORY_ROOM_DESTINATION_REQUIRED',
      ...durableFreeTextClarification('INVENTORY_ITEM_CORRECT', `Which recorded room does “${floorWord}” mean for ${selected.name}? Use its exact room name.`),
      blocks: [{ type: 'SUMMARY', id: 'inventory-room-destination', title: 'Choose the exact destination room', body: 'A floor description can refer to more than one room. Nothing has changed.', tone: 'CAUTION', actions: [] }], suggestions: [],
    };
  }
  const stated = INVENTORY_CORRECTION_FIELDS[field].kind === 'DATE' ? message.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? null : null;
  const approximateSeason = field === 'installedOn' || field === 'purchasedOn' ? approximateInventorySeason(message) : null;
  if (INVENTORY_CORRECTION_FIELDS[field].kind === 'DATE' && !stated && !approximateSeason && typedTarget.kind !== 'TARGET' && current) {
    const label = INVENTORY_CORRECTION_FIELDS[field].label;
    const currentDisplay = humanDate(new Date(`${current}T00:00:00.000Z`)) ?? current;
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'INVENTORY_CORRECTION_DATE_REQUIRED',
      ...durableFreeTextClarification('INVENTORY_ITEM_CORRECT', `What should the ${label} be for ${selected.name}? (e.g., June 15, 2020 or 2020-06-15)`),
      blocks: [{
        type: 'SUMMARY', id: 'inventory-correct-date-needed',
        title: `What should the ${label} be for ${selected.name}?`,
        body: `Currently saved as ${currentDisplay}. Enter the new date below before reviewing the change.`,
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  // Record-correction wording can pre-select an exact recorded destination; physical "move" requests returned the
  // unavailable-operation boundary above. A floor word ("downstairs") was already sent to a clarification above.
  const statedRoomId = isRoomLink ? statedDestinationRoomId(message, dynamicOptions ?? []) : null;
  const proposed = isRoomLink ? (statedRoomId ?? current ?? INVENTORY_CORRECTION_NO_ROOM_VALUE) : (approximateSeason?.value ?? (stated && isValidDateEditInput(stated) ? stated : current));
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = inventoryItemContextVersion(selected);
  const input = InventoryItemCorrectionInputSchema.parse({
    itemId: selected.id, field, value: proposed,
    ...(approximateSeason ? { datePrecision: approximateSeason.datePrecision, dateRangeEnd: approximateSeason.dateRangeEnd } : stated && (field === 'installedOn' || field === 'purchasedOn') ? { datePrecision: 'EXACT_DATE' } : {}),
  });
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_CORRECTION_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      inventoryCorrection: input, inventoryCorrectionContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'inventory-correct-review', title: `Review this ${INVENTORY_CORRECTION_FIELDS[field].label} correction`, body: 'Nothing has changed yet. Enter the corrected value, then confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: approximateSeason
      ? { ...inventoryCorrectionConfirmation(selected, field, current, proposed, 1, expiresAt, dynamicOptions), fields: [{ label: 'Item', value: selected.name }, { label: 'Current value', value: inventoryFieldDisplay(field, current, dynamicOptions) }, { label: 'Corrected approximate date', value: approximateSeason.label }], editableFields: [] }
      : inventoryCorrectionConfirmation(selected, field, current, proposed, 1, expiresAt, dynamicOptions),
    suggestions: [],
  };
}

registerCapabilityHandler('inventory.item-correct', async (envelope) => inventoryItemCorrectResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

// ── Add an inventory item (user-initiated) ───────────────────────────────────────────────────────────────
// An item is added inline only from the declared "Add an item" action. The form collects identity only (name,
// category, room, optional brand and model); dates, costs, condition and notes are then correctable inline through
// INVENTORY_ITEM_CORRECT. Confirming writes through inventoryService.createItem -- the same writer the Inventory page
// uses, including its water-heater, room-required and one-per-major-appliance rules -- and repeats the three
// stale-analysis markers the traditional POST controller calls.

export { INVENTORY_ADD_MESSAGE, inventoryAddItemAction };

export const INVENTORY_CREATE_CAPTURE_KEY = 'INVENTORY_ITEM_CREATE_INPUTS';

export const INVENTORY_NO_ROOM_VALUE = 'NONE';

type InventoryCreateInput = z.infer<typeof InventoryCreateInputSchema>;
type InventoryCreateSeed = { entered: Partial<InventoryCreateInput>; unresolvedRoomName?: string };

const GENERIC_INVENTORY_ITEM_NAMES = new Set(['item', 'thing', 'something', 'stuff', 'junk']);

function normalizedInventoryPhrase(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function inferredInventoryCategory(name: string): InventoryCreateInput['category'] | undefined {
  if (/\b(?:microwave|dishwasher|refrigerator|fridge|freezer|oven|range|washer|washing machine|dryer|stove|cooktop|garbage disposal|ice maker)\b/i.test(name)) return 'APPLIANCE';
  if (/\b(?:furnace|boiler|heat pump|air conditioner|hvac)\b/i.test(name)) return 'HVAC';
  if (/\b(?:water heater|sump pump|faucet|toilet)\b/i.test(name)) return 'PLUMBING';
  if (/\b(?:smoke detector|carbon monoxide detector|co detector|fire extinguisher)\b/i.test(name)) return 'SAFETY';
  if (/\b(?:thermostat|smart lock|video doorbell|security camera)\b/i.test(name)) return 'SMART_HOME';
  if (/\b(?:television|tv|computer|monitor|speaker)\b/i.test(name)) return 'ELECTRONICS';
  if (/\b(?:sofa|couch|table|chair|desk|bed|dresser)\b/i.test(name)) return 'FURNITURE';
  return undefined;
}

export function inventoryCreateSeedFromMessage(message: string, rooms: Array<{ id: string; name: string }>): InventoryCreateSeed | null {
  const cleaned = message.trim().replace(/[.!?]+$/, '').trim();
  if (normalizedInventoryPhrase(cleaned) === normalizedInventoryPhrase(INVENTORY_ADD_MESSAGE)) return { entered: {} };
  const conversational = cleaned.match(/^(?:i|we)\s+(?:just\s+)?(?:got|bought|purchased)\s+(.+?)[—,;:-]+\s*(?:please\s+)?(?:add|record|log)\s+(?:it|that)$/i);
  const match = conversational ? [conversational[0], conversational[1]] : cleaned.match(/^(?:please\s+)?(?:add|record|create)\s+(.+)$/i);
  if (!match) return null;
  let remainder = match[1].trim();
  remainder = remainder.replace(/^(?:an?\s+inventory\s+record\s+for\s+)/i, '');
  const explicitlyNoRoom = /\bwith\s+no\s+room\b/i.test(remainder);
  remainder = remainder.replace(/\s+with\s+no\s+room\b/i, '').trim();
  remainder = remainder.replace(/\s+as\s+(?:an?\s+)?(?:appliance|hvac(?:\s+system)?|plumbing(?:\s+item)?|electrical(?:\s+item)?|safety(?:\s+item)?|whole[- ]home\s+system)\b/i, '').trim();
  let roomMention: string | undefined;
  const placement = remainder.match(/^(.+?)\s+(?:to|in|for)\s+(.+)$/i);
  if (placement) {
    remainder = placement[1].trim();
    roomMention = placement[2].trim().replace(/^(?:the|my)\s+/i, '');
  }
  const rawName = remainder.replace(/^(?:(?:some|a|an|the|new|another)\s+)+/i, '').trim();
  const normalizedName = normalizedInventoryPhrase(rawName);
  const meaningfulName = normalizedName && !GENERIC_INVENTORY_ITEM_NAMES.has(normalizedName) ? rawName.replace(/^\w/, (letter) => letter.toUpperCase()) : undefined;
  const resolvedRoom = roomMention
    ? rooms.find((room) => {
      const recorded = normalizedInventoryPhrase(room.name);
      const mentioned = normalizedInventoryPhrase(roomMention);
      return recorded === mentioned || `${recorded} room` === mentioned;
    })
    : undefined;
  const inferredCategory = meaningfulName ? inferredInventoryCategory(meaningfulName) : undefined;
  return {
    entered: {
      ...(meaningfulName ? { name: meaningfulName, category: inferredCategory } : {}),
      ...(resolvedRoom ? { roomId: resolvedRoom.id } : explicitlyNoRoom ? { roomId: INVENTORY_NO_ROOM_VALUE } : {}),
    },
    ...(roomMention && !resolvedRoom ? { unresolvedRoomName: roomMention } : {}),
  };
}


export async function inventoryCreateRooms(propertyId: string): Promise<Array<{ id: string; name: string }>> {
  return prisma.inventoryRoom.findMany({ where: { propertyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
}

// The room options are part of the form, so the version changes when the room list does.
const inventoryCreateVersionFor = (propertyId: string, rooms: Array<{ id: string }>): string => createHash('sha256').update(`inventory-create:${propertyId}:${rooms.map((room) => room.id).sort().join(',')}`).digest('hex');

export async function inventoryCreateContextVersion(propertyId: string): Promise<string> {
  return inventoryCreateVersionFor(propertyId, await inventoryCreateRooms(propertyId));
}

/** After a few rooms, or before a long list of them, where it would be out of sight. */
function createRoomOptions(rooms: Array<{ id: string; name: string }>) {
  const recorded = rooms.map((room) => ({ label: room.name, value: room.id }));
  const added = { label: 'Add a new room', value: INVENTORY_NEW_ROOM_VALUE };
  return rooms.length > 8 ? [added, ...recorded, noRoomOption()] : [...recorded, added, noRoomOption()];
}

const inNewRoom = { fieldKey: 'roomId', operator: 'EQUALS' as const, value: INVENTORY_NEW_ROOM_VALUE };

function inventoryCreateCaptureRequest(contextVersion: string, rooms: Array<{ id: string; name: string }>, entered?: Partial<InventoryCreateInput>): AskCaptureRequest {
  return {
    requirementId: 'inventory-create-inputs', captureKey: INVENTORY_CREATE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: 'Add an item', question: 'Which item would you like to add?',
    helpText: 'Only name, category, and room are required. You’ll review everything before it’s added.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'name', label: 'Item name', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 120 } },
      { key: 'category', label: 'Category', required: true, inputSchema: { type: 'SINGLE_SELECT', options: INVENTORY_CATEGORY_VALUES.map((value) => ({ label: inventoryCategoryLabel(value), value })) } },
      { key: 'roomId', label: 'Room', required: true, ...(rooms.length ? {} : { helpText: 'This home has no rooms yet. Appliances and belongings need one, so add it here.' }), inputSchema: { type: 'SINGLE_SELECT', options: createRoomOptions(rooms) } },
      { key: 'newRoomType', label: 'New room type', required: true, when: inNewRoom, inputSchema: { type: 'SINGLE_SELECT', options: ROOM_TYPE_VALUES.map((value) => ({ label: roomNameFromType(value), value })) } },
      { key: 'newRoomName', label: 'New room name', helpText: 'Leave it blank to use the room type.', required: false, when: inNewRoom, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
      { key: 'brand', label: 'Brand', helpText: 'Optional.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
      { key: 'model', label: 'Model', helpText: 'Optional.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
      { key: 'condition', label: 'Condition', helpText: 'Optional.', required: false, inputSchema: { type: 'SINGLE_SELECT', options: ['NEW', 'GOOD', 'FAIR', 'POOR', 'UNKNOWN'].map((value) => ({ label: value === 'UNKNOWN' ? 'Not sure' : value.toLowerCase().replace(/^./, (letter) => letter.toUpperCase()), value })) } },
      { key: 'serialNo', label: 'Serial number', helpText: 'Optional.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 160 } },
      { key: 'purchasedOn', label: 'Purchase date', helpText: 'Optional. A month or a year is fine.', required: false, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: [...KNOWN_PRECISIONS], allowFuture: false } },
      { key: 'installedOn', label: 'Installation date', helpText: 'Optional. A month or a year is fine.', required: false, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: [...KNOWN_PRECISIONS], allowFuture: false } },
      { key: 'lastServicedOn', label: 'Last serviced date', helpText: 'Optional.', required: false, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'], allowFuture: false } },
      { key: 'purchaseCostUsd', label: 'Purchase cost', helpText: 'Optional.', required: false, inputSchema: { type: 'DECIMAL', min: 0, max: 10_000_000, unit: 'USD' } },
      { key: 'replacementCostUsd', label: 'Replacement cost', helpText: 'Optional.', required: false, inputSchema: { type: 'DECIMAL', min: 0, max: 10_000_000, unit: 'USD' } },
      { key: 'notes', label: 'Notes', helpText: 'Optional purchase, condition, service or warranty notes.', required: false, inputSchema: { type: 'LONG_TEXT', maxLength: 2000 } },
    ] },
    currentAnswer: { name: entered?.name ?? null, category: entered?.category ?? null, roomId: entered?.roomId ?? null, newRoomType: entered?.newRoomType ?? null, newRoomName: entered?.newRoomName ?? null, brand: entered?.brand ?? null, model: entered?.model ?? null, condition: entered?.condition ?? null, serialNo: entered?.serialNo ?? null, purchasedOn: itemDateAnswer(entered?.purchasedOn), installedOn: itemDateAnswer(entered?.installedOn), lastServicedOn: entered?.lastServicedOn ? { precision: 'EXACT_DATE', value: entered.lastServicedOn } : null, purchaseCostUsd: entered?.purchaseCostUsd ?? null, replacementCostUsd: entered?.replacementCostUsd ?? null, notes: entered?.notes ?? null },
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null,
    expectedContextVersion: contextVersion,
  };
}

// The writer's own rules, checked before the review card so a doomed request is corrected up front instead of failing
// at confirm. Returns the reason the item cannot be added, or null.
export async function inventoryCreateBlocker(propertyId: string, input: InventoryCreateInput, rooms: Array<{ id: string; name: string }>): Promise<{ code: string; title: string; body: string } | null> {
  if (input.roomId === INVENTORY_NEW_ROOM_VALUE) {
    const same = rooms.find((room) => roomNameKey(room.name) === roomNameKey(input.newRoomName ?? ''));
    if (same) return { code: 'ROOM_NAME_ALREADY_USED', title: `This home already has a room named "${same.name}"`, body: `Choose "${same.name}" from the rooms, or give the new room a different name. Nothing has been added.` };
  } else if (input.roomId !== INVENTORY_NO_ROOM_VALUE && !rooms.some((room) => room.id === input.roomId)) {
    return { code: 'INVENTORY_ROOM_UNKNOWN', title: 'That room is not in this home', body: 'Choose one of the recorded rooms, "Add a new room", or "No room". Nothing has been added.' };
  }
  if (ROOM_REQUIRED_CATEGORIES.has(input.category) && input.roomId === INVENTORY_NO_ROOM_VALUE) {
    return { code: 'INVENTORY_ROOM_REQUIRED', title: 'Choose a room for this item', body: rooms.length ? 'Appliances and belongings need a room; only whole-home systems can be recorded without one. Nothing has been added.' : 'Appliances and belongings need a room and this home has none yet. Choose "Add a new room" to add one with this item. Nothing has been added.' };
  }
  if (input.category === 'APPLIANCE' && isWaterHeaterInventoryName(input.name)) {
    return { code: 'INVENTORY_WATER_HEATER_CATEGORY', title: 'Water heaters are plumbing systems', body: 'Choose the Plumbing category for a water heater. Nothing has been added.' };
  }
  return null;
}

/**
 * Possible duplicates of an item about to be added (owner request 2026-12-15). Only major appliances were refused as duplicates; any other item
 * could be recorded twice. The review now lists an existing item with the same name in the same room (case and extra spaces ignored), and any
 * item with the same serial number (case, spaces and dashes ignored). This warns and never blocks: two identical lamps in one room are real.
 */
export const inventoryNameKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();
export const inventorySerialKey = (serial: string): string => serial.replace(/[\s-]+/g, '').toUpperCase();

export async function inventoryDuplicateCandidates(propertyId: string, input: { name: string; roomId: string; serialNo?: string | null }): Promise<Array<{ id: string; name: string; roomName: string | null; reason: 'SAME_NAME_IN_ROOM' | 'SAME_SERIAL' }>> {
  const roomId = input.roomId === INVENTORY_NO_ROOM_VALUE ? null : input.roomId;
  const items = await prisma.inventoryItem.findMany({
    where: { propertyId, ...visibleInventoryItemWhere() },
    select: { id: true, name: true, roomId: true, serialNo: true, serialNumber: true, room: { select: { name: true } } },
  });
  const nameKey = inventoryNameKey(input.name);
  const serialKey = input.serialNo ? inventorySerialKey(input.serialNo) : null;
  const found: Array<{ id: string; name: string; roomName: string | null; reason: 'SAME_NAME_IN_ROOM' | 'SAME_SERIAL' }> = [];
  for (const item of items) {
    const sameSerial = Boolean(serialKey) && [item.serialNo, item.serialNumber].some((value) => value && inventorySerialKey(value) === serialKey);
    const sameNameInRoom = inventoryNameKey(item.name) === nameKey && (item.roomId ?? null) === roomId;
    if (sameSerial || sameNameInRoom) found.push({ id: item.id, name: item.name, roomName: item.room?.name ?? null, reason: sameSerial ? 'SAME_SERIAL' : 'SAME_NAME_IN_ROOM' });
  }
  return found.slice(0, 5);
}

export async function inventoryItemCreateResult(userId: string, propertyId: string, suppliedInput: InventoryCreateInput | undefined, sourceExecutionId: string | null, initialRoomId?: string | null, initialSeed?: InventoryCreateSeed): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'inventory-add-permission', title: 'A contributor or owner can add an item', body: 'Your role can view the inventory but not add to it. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const rooms = await inventoryCreateRooms(propertyId);
  const contextVersion = inventoryCreateVersionFor(propertyId, rooms);
  if (!suppliedInput) {
    const roomId = initialRoomId && rooms.some((room) => room.id === initialRoomId) ? initialRoomId : initialSeed?.entered.roomId;
    // A room that was named but isn't recorded is already typed in, should it be a new one.
    const named = initialSeed?.unresolvedRoomName?.slice(0, 80).replace(/^\w/, (letter) => letter.toUpperCase());
    const entered = { ...initialSeed?.entered, ...(roomId ? { roomId } : {}), ...(named ? { newRoomName: named } : {}) };
    const needsItemName = !entered.name;
    const body = initialSeed?.unresolvedRoomName
      ? `I couldn't find a recorded room named "${initialSeed.unresolvedRoomName}". Choose one of this home's rooms, or "Add a new room"; the item details I could identify are kept below.`
      : needsItemName
        ? 'Tell me the specific item to record. The room I could identify is kept below.'
        : 'Review the details I could identify, complete anything missing, then continue to confirmation.';
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_CREATE_INPUT_REQUIRED', contextVersion,
      parameters: { sourceExecutionId },
      blocks: [{ type: 'SUMMARY', id: 'inventory-create-input', title: initialSeed?.unresolvedRoomName ? 'Choose a recorded room' : needsItemName ? 'Which item should I record?' : 'Review the item details', body: `${body} Nothing has been added yet.`, tone: initialSeed?.unresolvedRoomName ? 'CAUTION' : 'DEFAULT', actions: [] }],
      captureRequests: [inventoryCreateCaptureRequest(contextVersion, rooms, entered)], suggestions: [],
    };
  }
  const blocker = await inventoryCreateBlocker(propertyId, suppliedInput, rooms);
  if (blocker) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: blocker.code, contextVersion,
      parameters: { sourceExecutionId },
      blocks: [{ type: 'SUMMARY', id: 'inventory-create-blocked', title: blocker.title, body: blocker.body, tone: 'CAUTION', actions: [] }],
      captureRequests: [inventoryCreateCaptureRequest(contextVersion, rooms, suppliedInput)], suggestions: [],
    };
  }
  const newRoom = suppliedInput.roomId === INVENTORY_NEW_ROOM_VALUE && suppliedInput.newRoomType ? { type: suppliedInput.newRoomType, name: suppliedInput.newRoomName ?? roomNameFromType(suppliedInput.newRoomType) } : null;
  // As when a room is added by itself: a basement the home profile rules out is allowed, and the review says so.
  const basementConflict = newRoom ? await basementProfileConflict(propertyId, newRoom) : null;
  const roomName = newRoom ? `${newRoom.name} (new room)` : suppliedInput.roomId === INVENTORY_NO_ROOM_VALUE ? 'No room (whole home)' : rooms.find((room) => room.id === suppliedInput.roomId)?.name ?? '';
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const duplicates = await inventoryDuplicateCandidates(propertyId, suppliedInput);
  const sameSerial = duplicates.some((duplicate) => duplicate.reason === 'SAME_SERIAL');
  const duplicateWarning = duplicates.length === 0 ? null
    : sameSerial ? 'An item with this serial number is already recorded. Open it to check before adding a second record.'
      : `"${duplicates[0].name}" is already recorded in ${duplicates[0].roomName ? `the ${duplicates[0].roomName}` : 'this home with no room'}. Open it to check, or add this one if it is a second item.`;
  const duplicateBlocks: AskOperationResult['blocks'] = duplicates.length === 0 ? [] : [
    { type: 'SUMMARY', id: 'inventory-create-possible-duplicate', title: sameSerial ? 'This serial number is already recorded' : 'This item may already be recorded', body: duplicateWarning!, tone: 'CAUTION', actions: [] },
    {
      type: 'GROUPED_LIST', id: 'inventory-create-duplicates', title: 'Already recorded', recordKind: 'INVENTORY_ITEM', filters: [], actions: [],
      sections: [{ id: 'already-recorded', title: 'Already recorded', count: duplicates.length, items: duplicates.map((duplicate) => ({
        id: duplicate.id, title: duplicate.name, entityType: 'INVENTORY_ITEM', description: duplicate.reason === 'SAME_SERIAL' ? 'Same serial number' : 'Same name in the same room',
        meta: [duplicate.roomName ?? 'No room'], status: null, href: null,
      })) }],
    },
  ];
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_CREATE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inventoryCreate: suppliedInput, inventoryCreateContextVersion: contextVersion, sourceExecutionId, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inventory-create-review', title: newRoom ? 'Review this item and its new room' : 'Review this item', body: 'You entered these details. Nothing is added until you confirm.', tone: 'DEFAULT', actions: [] },
      ...(basementConflict ? [{ type: 'SUMMARY' as const, id: 'inventory-create-basement-profile', title: 'Your home profile says there is no basement', body: `${basementConflict} You can still add this room if the profile is wrong.`, tone: 'CAUTION' as const, actions: [] }] : []), ...duplicateBlocks],
    confirmation: {
      // Browser run 2026-12-14 (RI-10): the id covers every proposed field, so a changed room or brand is a new proposal
      // (the review card then clears its consent), not the same one re-shown.
      confirmationId: `inventory-create-${createHash('sha256').update(`${propertyId}:${JSON.stringify(Object.entries(suppliedInput).sort(([a], [b]) => a.localeCompare(b)))}`).digest('hex').slice(0, 12)}-1`, version: 1,
      title: `Add "${suppliedInput.name}" to your inventory?`,
      description: [basementConflict, duplicateWarning ? `${duplicateWarning} Adding creates a separate record.` : newRoom ? null : 'Add this item to your home inventory.', newRoom ? `This adds the room "${newRoom.name}" and puts the item in it.` : null].filter(Boolean).join(' '),
      fields: [
        { label: 'Item name', value: suppliedInput.name }, { label: 'Category', value: inventoryCategoryLabel(suppliedInput.category) }, { label: 'Room', value: roomName },
        ...(newRoom && newRoom.name !== roomNameFromType(newRoom.type) ? [{ label: 'New room type', value: roomNameFromType(newRoom.type) }] : []),
        ...(suppliedInput.brand ? [{ label: 'Brand', value: suppliedInput.brand }] : []),
        ...(suppliedInput.model ? [{ label: 'Model', value: suppliedInput.model }] : []),
        ...(suppliedInput.condition && suppliedInput.condition !== 'UNKNOWN' ? [{ label: 'Condition', value: suppliedInput.condition.toLowerCase().replace(/^./, (letter) => letter.toUpperCase()) }] : []),
        ...(suppliedInput.serialNo ? [{ label: 'Serial number', value: suppliedInput.serialNo }] : []),
        ...(suppliedInput.purchasedOn ? [{ label: 'Purchase date', value: itemDateWords(suppliedInput.purchasedOn) }] : []),
        ...(suppliedInput.installedOn ? [{ label: 'Installation date', value: itemDateWords(suppliedInput.installedOn) }] : []),
        ...(suppliedInput.lastServicedOn ? [{ label: 'Last serviced', value: suppliedInput.lastServicedOn }] : []),
        ...(suppliedInput.purchaseCostUsd != null ? [{ label: 'Purchase cost', value: `$${suppliedInput.purchaseCostUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` }] : []),
        ...(suppliedInput.replacementCostUsd != null ? [{ label: 'Replacement cost', value: `$${suppliedInput.replacementCostUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` }] : []),
        ...(suppliedInput.notes ? [{ label: 'Notes', value: suppliedInput.notes }] : []),
      ],
      editableFields: [], confirmLabel: newRoom ? 'Add room and item' : 'Add item', consentText: newRoom ? 'Yes, add this room and this item to my home record.' : 'Yes, add this item to my home inventory.', expiresAt: expiresAt.toISOString(),
    },
    // Kept so the entry can be changed and resubmitted before confirming.
    captureRequests: [inventoryCreateCaptureRequest(contextVersion, rooms, suppliedInput)],
    suggestions: [],
  };
}

registerCapabilityHandler('inventory.create', async (envelope) => {
  const declaredAddAction = envelope.launchContext?.operationId === 'INVENTORY_ITEM_CREATE'
    && envelope.launchContext.surface !== 'ASK_REFRESH'
    && envelope.message === INVENTORY_ADD_MESSAGE;
  if (declaredAddAction) {
    // "Add an item to <room>" names its room: if that room is gone or was changed since the suggestion was offered, it is stale and
    // must not quietly open the form with no room chosen.
    const launch = envelope.launchContext;
    if (launch?.outcomeKey === 'ADD_ITEM_TO_ROOM' && launch.entityType === 'INVENTORY_ROOM' && launch.entityId) {
      const rooms = await prisma.inventoryRoom.findMany({ where: { id: launch.entityId, propertyId: envelope.propertyId! }, select: { id: true, updatedAt: true } });
      const typedRoom = resolveTypedActionTarget(rooms, launch, { entityType: 'INVENTORY_ROOM', outcomeRegistered: true, versionOf: roomContextVersion });
      if (typedRoom.kind === 'STALE') return staleSuggestedActionResult();
    }
    return inventoryItemCreateResult(
      envelope.userId,
      envelope.propertyId!,
      undefined,
      envelope.launchContext?.sourceExecutionId ?? null,
      envelope.launchContext?.entityType === 'INVENTORY_ROOM' ? envelope.launchContext.entityId ?? null : null,
    );
  }
  if (envelope.launchContext?.surface !== 'ASK_REFRESH') {
    const rooms = await inventoryCreateRooms(envelope.propertyId!);
    const seed = inventoryCreateSeedFromMessage(envelope.message, rooms);
    if (seed) return inventoryItemCreateResult(envelope.userId, envelope.propertyId!, undefined, null, null, seed);
    if (/^\s*(?:please\s+)?(?:add|create|record|log|register)\s+(?:a\s+|an\s+|new\s+)?(?:inventory\s+)?(?:item|appliance|belonging|thing)\b/i.test(envelope.message ?? '')) {
      return inventoryItemCreateResult(envelope.userId, envelope.propertyId!, undefined, null, null);
    }
  }
  // A refresh of an in-progress add, or a message outside the narrow explicit-create grammar: never start/reset a form.
  return {
    status: 'NOT_APPLICABLE', reasonCode: 'ASK_INVENTORY_CREATE_NOT_DIRECTLY_ROUTABLE',
    blocks: [{ type: 'SUMMARY', id: 'inventory-create-not-routable', title: 'Use the Add an item button', body: 'Items are added from the inventory list in your home summary. Nothing has changed.', tone: 'DEFAULT', actions: [] }],
    suggestions: [],
  };
});
