// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { getCaptureDefinition } from '../../../modules/propertyContext/catalog/captureRegistry';
import { PROPERTY_AREA_CAPTURE_FEATURE, PROPERTY_AREA_CAPTURE_OPERATION, PROPERTY_AREA_CAPTURE_SCOPES, type PropertyAreaCaptureScope } from '../../../modules/propertyContext/catalog/featureRequirementRegistry';
import { getFactDefinition, PROPERTY_FACT_CATALOG } from '../../../modules/propertyContext/catalog/factCatalog';
import { getContextCompleteness } from '../../../modules/propertyContext/application/getContextCompleteness';
import { HouseholdRole, MaintenanceTaskStatus } from '@prisma/client';
import { PropertyMaintenanceTaskService } from '../../PropertyMaintenanceTask.service';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { type AskCaptureRequest, type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { isPropertyCompletenessRequest, type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { normalizeAnswers } from '../../../modules/propertyContext/application/captureFeatureContext';
import { getPropertyContext } from '../../../modules/propertyContext/application/getPropertyContext';
import { getPropertyRecordOverview } from '../../propertyRecordOverview.service';
import { humanDate } from '../askFormatting';
import { floodAtAddress, floodNote } from '../../environment/addressFloodZone.service';
import { areaFormFields, type AreaHome, NOT_BEFORE_THE_HOME, areaOf, areaSensitivity, areaValueDisplay, readAreaAnswers, readAreaChanges, recordedAreaAnswers, recordedAreaValue, type AreaRequirement } from '../support/areaForm';
import { answerableUnmetFacts, areaFormTitle, AREA_CAPTURE_MESSAGES, areaCaptureProgress, areaEditAction, areaEditBlock, otherAreasWithAskableFacts, derivedFactsNote, areaLabel, areaProgressBlock, ensurePropertyAccess, isAreaCaptureScope, PROPERTY_SCOPE_LABELS, readablePropertyValue } from '../askHandlerSupport';
import { ROOM_ADD_MESSAGE, roomRenameItemActions } from '../handlers/homeRecordWrites.handler';
import { INVENTORY_ADD_MESSAGE } from '../handlers/inventory.handler';
import { INVENTORY_ADD_ROLE_NOTE, inventoryAddItemToRoomRowAction } from '../handlers/inventoryAskActions';
import { isRoomSummaryRequest } from '../support/roomSummaryIntent';
import { roomMapFacts } from '../support/roomMap';
import { collectionDescriptor } from '../support/collectionDescriptor';


// IW-PRES-020 (FRD v1.91): the Property Context's own completeness as a ring. The percent is the domain's
// (`completenessPercent`, known facts of all applicable facts across the areas); the basis says exactly that. The tiles are
// the domain's own counts of missing, conflicted and stale facts. Remediation is kept in the compact improvement list
// below rather than duplicated as progress-card next steps. Nothing is recomputed here beyond the sums of what the
// domain reports; with no applicable facts there is no ring.
type CompletenessScopeRow = { scope: string; knownFacts: number; totalFacts: number; missingFactKeys: readonly string[]; conflictedFactKeys: readonly string[]; staleFactKeys: readonly string[] };
const unmetFactKeys = (row: CompletenessScopeRow) => [...row.missingFactKeys, ...row.conflictedFactKeys, ...row.staleFactKeys];
// The count a "Fill in missing details" button is judged by: what the homeowner can answer, not everything still open.
const answerableUnmetCount = (row: CompletenessScopeRow) => answerableUnmetFacts(row.scope, unmetFactKeys(row)).answerable.length;
// When nothing in an area can be answered here, say why instead of leaving a button that leads to a dead end.
function completenessRowDescription(row: CompletenessScopeRow): string {
  const base = `${row.knownFacts} of ${row.totalFacts} complete`;
  const { answerable, derived } = answerableUnmetFacts(row.scope, unmetFactKeys(row));
  const note = answerable.length === 0 ? derivedFactsNote(derived) : null;
  return note ? `${base}. ${note}` : base;
}

export function propertyCompletenessProgress(
  completeness: { completenessPercent: number; scopes: Array<{ scope: string; totalFacts: number; knownFacts: number; completenessPercent: number; missingFactKeys: string[]; conflictedFactKeys: string[]; staleFactKeys: string[] }> },
  incompleteScopes: ReadonlyArray<{ scope: string; totalFacts: number; knownFacts: number; completenessPercent: number; missingFactKeys: string[]; conflictedFactKeys: string[]; staleFactKeys: string[] }>,
  propertyId: string,
  canManage: boolean,
): Extract<AskPresentationBlock, { type: 'PROGRESS' }> | null {
  const total = completeness.scopes.reduce((sum, scope) => sum + scope.totalFacts, 0);
  if (total === 0) return null;
  const known = completeness.scopes.reduce((sum, scope) => sum + scope.knownFacts, 0);
  const sum = (pick: (scope: typeof completeness.scopes[number]) => number) => completeness.scopes.reduce((count, scope) => count + pick(scope), 0);
  const metric = (label: string, value: number) => ({ label, value: String(value), tone: value ? 'CAUTION' as const : 'DEFAULT' as const });
  return {
    type: 'PROGRESS', id: 'property-completeness-progress', title: 'Property details completeness',
    percent: completeness.completenessPercent,
    basis: `${known} of ${total} details filled in across ${completeness.scopes.length} area${completeness.scopes.length === 1 ? '' : 's'}`,
    // Only what there is to do: three zeros say nothing.
    metrics: [
      metric('Missing', sum((scope) => scope.missingFactKeys.length)),
      metric('Don’t match', sum((scope) => scope.conflictedFactKeys.length)),
      metric('Out of date', sum((scope) => scope.staleFactKeys.length)),
    ].filter((entry) => entry.value !== '0'),
    // The compact improvement list directly below the score owns the next actions. Keeping a second
    // three-card copy here made the same areas and capture buttons appear twice in one answer.
    nextSteps: [],
    actions: [],
  };
}

// Property Summary P-2 (ASK_COZY_CONVERSATIONAL_UI_GAP_AUDIT.md §16, FRD v1.154): PROPERTY_SUMMARY is a conversational synthesis operation,
// not an aggregate rendering of every property-record collection. A vague overview question ("Tell me about my home") gets a short,
// grounded prose synthesis -- never a serialization of every table the backend happens to expose. Inventory, warranties and documents
// already have their own dedicated, filterable, calm-certified answers (INVENTORY_LOOKUP/WARRANTY_LOOKUP/DOCUMENT_LOOKUP); embedding
// uncertified copies of them here would only duplicate worse versions of already-shipped work. Household has no dedicated read operation
// yet, so it is dropped without a redirect invented for it. Timeline is not reproduced either (HOME_TIMELINE_EVENTS/HOME_CHANGE_SUMMARY
// own that); "a recent material change" is deliberately deferred here (it would need HOME_CHANGE_SUMMARY's own live-action reconciliation,
// not just its materiality filter, to avoid mentioning a change that reconciliation would have dropped as stale) -- "What changed
// recently?" is offered as a standing follow-up regardless, which answers it properly through that operation.

/** One or two grounded prose sentences from recorded values only; an unrecorded field is omitted, never printed as "Not recorded". */
export function propertyOverviewFactsSentence(property: {
  dwellingType: string | null; yearBuilt: number | null; propertySize: number | null; bedrooms: number | null; bathrooms: number | null;
}): string | null {
  const hasDwelling = Boolean(property.dwellingType) && property.dwellingType !== 'UNKNOWN';
  const noun = hasDwelling ? readablePropertyValue(property.dwellingType).toLowerCase() : 'home';
  const bedsBaths = property.bedrooms != null && property.bathrooms != null ? `${property.bedrooms}-bedroom, ${property.bathrooms}-bath ` : '';
  const built = property.yearBuilt != null ? ` built in ${property.yearBuilt}` : '';
  const size = property.propertySize != null ? `, with ${new Intl.NumberFormat('en-US').format(property.propertySize)} sq ft of living space` : '';
  if (!bedsBaths && !hasDwelling && !built && !size) return null;
  return `This is a ${bedsBaths}${noun}${built}${size}.`;
}

type OverviewFactProperty = {
  dwellingType: string | null; yearBuilt: number | null; propertySize: number | null; bedrooms: number | null; bathrooms: number | null;
  occupancyStatus?: string | null; occupantsCount?: number | null; heatingType?: string | null; coolingType?: string | null; roofType?: string | null;
  waterSource?: string | null; sewerSystem?: string | null; primaryHeatingFuel?: string | null;
  stories?: number | null; hasGarage?: boolean | null; garageSpaces?: number | null;
  purchasePriceCents?: number | null; purchaseDate?: Date | string | null;
  hasHoa?: boolean | null; hoaMonthlyCents?: number | null;
  latestTaxYear?: number | null; annualPropertyTaxCents?: number | null; assessedValueCents?: number | null;
};

// "Hvac" and "Central Ac" are what the generic title-casing would print for these two enums.
const OVERVIEW_FACT_LABELS: Record<string, string> = { HVAC: 'HVAC', CENTRAL_AC: 'Central AC', WINDOW_AC: 'Window AC' };
const overviewEnumValue = (value: string | null | undefined): string | null =>
  value && value !== 'UNKNOWN' ? (OVERVIEW_FACT_LABELS[value] ?? readablePropertyValue(value)) : null;

function formatWholeDollarsFromCents(cents: number | null | undefined): string | null {
  if (typeof cents !== 'number' || !Number.isFinite(cents) || cents < 0) return null;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);
}

function formatPurchaseSummary(priceCents: number | null | undefined, date: Date | string | null | undefined): string | null {
  const price = formatWholeDollarsFromCents(priceCents);
  const parsed = date instanceof Date ? date : typeof date === 'string' ? new Date(date) : null;
  const monthYear = parsed && !Number.isNaN(parsed.getTime())
    ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(parsed)
    : null;
  if (price && monthYear) return `${price} (${monthYear})`;
  return price ?? monthYear;
}

function formatGarageSummary(hasGarage: boolean | null | undefined, spaces: number | null | undefined): string | null {
  if (typeof spaces === 'number' && spaces > 0) return `${spaces}-car garage`;
  if (hasGarage === true) return 'Yes';
  if (hasGarage === false) return 'No';
  return null;
}

/**
 * Compact overview facts for the fact grid (FRD Appendix C.10). Only canonical recorded values are included, so an unrecorded field is
 * simply absent. Occupant count is household-private: it is shown to an owner only (`includeOccupantCount`).
 */
export function propertyOverviewFactRows(property: OverviewFactProperty, options: { includeOccupantCount?: boolean } = {}) {
  const fact = (id: string, detail: string, recordedValue: string | null) => (recordedValue === null ? null : { id, values: { detail, recordedValue } });
  const taxYearSuffix = property.latestTaxYear != null ? ` (${property.latestTaxYear})` : '';
  const assessedDollars = formatWholeDollarsFromCents(property.assessedValueCents);
  const taxDollars = formatWholeDollarsFromCents(property.annualPropertyTaxCents);
  const hoaDollars = formatWholeDollarsFromCents(property.hoaMonthlyCents);
  return [
    fact('home-type', 'Home type', overviewEnumValue(property.dwellingType)),
    fact('year-built', 'Year built', property.yearBuilt != null ? String(property.yearBuilt) : null),
    fact('living-area', 'Living area', property.propertySize != null ? `${new Intl.NumberFormat('en-US').format(property.propertySize)} sq ft` : null),
    fact('bedrooms', 'Bedrooms', property.bedrooms != null ? String(property.bedrooms) : null),
    fact('bathrooms', 'Bathrooms', property.bathrooms != null ? readablePropertyValue(property.bathrooms) : null),
    fact('stories', 'Stories', property.stories != null ? String(property.stories) : null),
    fact('occupancy', 'Occupancy', overviewEnumValue(property.occupancyStatus)),
    options.includeOccupantCount ? fact('occupants', 'Occupants', property.occupantsCount != null ? String(property.occupantsCount) : null) : null,
    fact('garage', 'Garage', formatGarageSummary(property.hasGarage, property.garageSpaces)),
    fact('heating', 'Heating', overviewEnumValue(property.heatingType)),
    fact('heating-fuel', 'Heating fuel', property.primaryHeatingFuel?.trim() || null),
    fact('cooling', 'Cooling', overviewEnumValue(property.coolingType)),
    fact('roof', 'Roof', overviewEnumValue(property.roofType)),
    fact('water-source', 'Water source', overviewEnumValue(property.waterSource)),
    fact('sewer-system', 'Sewer system', overviewEnumValue(property.sewerSystem)),
    fact('purchase', 'Last recorded sale', formatPurchaseSummary(property.purchasePriceCents, property.purchaseDate)),
    fact('hoa', 'HOA dues', hoaDollars ? `${hoaDollars}/mo` : null),
    fact('assessed-value', 'Assessed value', assessedDollars ? `${assessedDollars}${taxYearSuffix}` : null),
    fact('property-tax', 'Property tax', taxDollars ? `${taxDollars}/yr${taxYearSuffix}` : null),
  ].filter((row): row is NonNullable<typeof row> => row !== null);
}

/** One plain line naming the headline facts that are not recorded, so the grid's gaps are explained without printing empty tiles. */
export function propertyOverviewMissingLine(property: OverviewFactProperty): string | null {
  const missing = [
    property.bedrooms == null ? 'bedrooms' : null,
    property.bathrooms == null ? 'bathrooms' : null,
    !overviewEnumValue(property.occupancyStatus) ? 'occupancy' : null,
  ].filter((name): name is string => name !== null);
  return missing.length ? `Not recorded yet: ${missing.join(', ')}.` : null;
}

/**
 * At most one status observation, in priority order: an actionable completeness issue (only when something is genuinely missing,
 * conflicted or stale -- never automatic), otherwise a plain reassurance. A recent material change would sit between these (see the
 * header note above for why it is not implemented yet).
 */
export function propertyOverviewStatusObservation(pendingDetailCount: number, overdueTaskCount = 0): string {
  // Browser run 2026-12-28 (CP-05): the summary said nothing suggested an urgent issue while 21 maintenance tasks were overdue. Overdue work is named instead.
  if (overdueTaskCount > 0) {
    return `${overdueTaskCount} maintenance task${overdueTaskCount === 1 ? ' is' : 's are'} overdue. Ask “What needs my attention at home?” to see what to do first.${pendingDetailCount > 0 ? ` ${pendingDetailCount} home detail${pendingDetailCount === 1 ? ' also needs' : 's also need'} review.` : ''}`;
  }
  // What the record doesn't show is never offered as reassurance: this answer has not looked for problems.
  if (pendingDetailCount > 0) return `${pendingDetailCount} home detail${pendingDetailCount === 1 ? '' : 's'} still need${pendingDetailCount === 1 ? 's' : ''} review.`;
  return 'Here is what your home record says.';
}

/** The deliberate workspace request. A normal summary stays concise; explicit browse language opens the current record index. */
export function isCompleteHomeRecordRequest(message: string): boolean {
  if (/\bhow\s+complete\b/i.test(message)) return false;
  return /\bbrowse\b.{0,28}\b(?:home|house|property)\s+record\b|\b(?:complete|full|entire|whole)\b.{0,28}\b(?:home|house|property)\s+record\b|\b(?:see|show|view|browse|review|open)\b.{0,28}\b(?:all|everything)\b.{0,28}\b(?:recorded|home\s+record)\b/i.test(message);
}

/**
 * The interpreted answer for "browse my home record": how many records it holds across how many areas, how complete it is, and what needs
 * review, before any list. Counts are recorded values only; an area that could not be read is left out of both numbers rather than counted as zero.
 */
export function recordOverviewLines(input: { percent: number | null; counts: ReadonlyArray<number | null | undefined>; pendingDetails: number; documentsNeedingReview: number }): { headline: string; supportLine: string } {
  const known = input.counts.filter((value): value is number => typeof value === 'number');
  const records = known.reduce((sum, value) => sum + value, 0);
  const areas = known.filter((value) => value > 0).length;
  const holds = `${records} ${records === 1 ? 'record' : 'records'} across ${areas} ${areas === 1 ? 'area' : 'areas'}`;
  const headline = input.percent == null ? `Your home record holds ${holds}.` : `Your home record holds ${holds}, and ${input.percent}% of your home’s details are filled in.`;
  const attention = [
    input.pendingDetails > 0 ? `${input.pendingDetails} home detail${input.pendingDetails === 1 ? '' : 's'} ${input.pendingDetails === 1 ? 'needs' : 'need'} review` : null,
    input.documentsNeedingReview > 0 ? `${input.documentsNeedingReview} document${input.documentsNeedingReview === 1 ? '' : 's'} ${input.documentsNeedingReview === 1 ? 'is' : 'are'} waiting for review` : null,
  ].filter((part): part is string => Boolean(part));
  return { headline, supportLine: attention.length ? `${attention.join(' and ')}. Where would you like to start?` : 'Nothing needs review right now. Where would you like to start?' };
}

/** The directions offered after the overview: each is the question that opens that area, so a choice is simply the next question asked. */
export function recordOverviewDirections(attention: boolean) {
  const direction = (id: string, label: string, message: string) => ({ id, label, message, active: false });
  return [
    ...(attention ? [direction('needs-attention', 'Needs attention', 'How complete is my home record?')] : []),
    direction('systems', 'Systems & appliances', 'Show my home inventory'),
    direction('documents', 'Documents', 'Show my home documents'),
    direction('warranties', 'Warranties', 'Show my warranties'),
    direction('history', 'Home history', 'Show my home timeline'),
    direction('rooms', 'Rooms', 'Show me my home by room.'),
    direction('permits', 'Permits', 'What is the status of my permits?'),
    direction('inspections', 'Inspections', 'Show me my inspection reports.'),
    direction('projects', 'Projects', 'Show me my home projects.'),
    direction('coverage', 'Coverage', 'Review my coverage.'),
  ];
}

/**
 * Browser run 2026-12-28 (BD-17): "Is the home wheelchair accessible?" got a clarification offering habits or the timeline. The home record holds no
 * accessibility facts, so the answer says that plainly and lists only what is recorded that bears on it: which rooms are on the entry level.
 */
export const HOME_ACCESSIBILITY_QUESTION = /\b(?:wheel ?chair|accessib(?:le|ility)|ada(?:\s+compliant)?|step[- ]free|no[- ]step|mobility|walker|ramps?|grab bars?|aging in place)\b/i;

export function homeAccessibilityAnswer(rooms: ReadonlyArray<{ name: string; type: string | null; floorLevel: number | null }>): AskOperationResult {
  const levels = [...new Set(rooms.map((room) => room.floorLevel).filter((level): level is number => typeof level === 'number' && level >= 0))].sort((a, b) => a - b);
  const entryLevel = levels.length ? levels[0] : null;
  const onEntry = entryLevel === null ? [] : rooms.filter((room) => room.floorLevel === entryLevel);
  const has = (type: string) => onEntry.some((room) => room.type === type);
  const facts: Array<{ label: string; body: string }> = entryLevel === null ? [] : [
    { label: `Rooms on level ${entryLevel}`, body: (() => { const list = onEntry.map((room) => room.name).join(', '); return list.length > 230 ? `${list.slice(0, 229).trimEnd()}…` : list; })() },
    { label: 'Bedroom on that level', body: has('BEDROOM') ? 'Yes' : 'None recorded' },
    { label: 'Bathroom on that level', body: has('BATHROOM') ? 'Yes' : 'None recorded' },
  ];
  return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: 'HOME_ACCESSIBILITY_NOT_RECORDED',
    blocks: [{
      type: 'SUMMARY', id: 'home-accessibility',
      title: 'Wheelchair accessibility isn’t recorded for this home',
      body: `Your home record has no accessibility details, such as step-free entrances, doorway widths, ramps or grab bars, so I can’t say whether the home is wheelchair accessible.${entryLevel === null ? ' No room has a floor level recorded either.' : ` What is recorded: the rooms on level ${entryLevel}, listed below.`} An accessibility specialist or occupational therapist can assess the home in person.`,
      ...(facts.length ? { bullets: facts } : {}), tone: 'DEFAULT', actions: [],
    }],
    suggestions: ['Find an accessibility contractor near me', 'Show my rooms'],
  };
}

async function propertySummaryResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  if (HOME_ACCESSIBILITY_QUESTION.test(message)) {
    await ensurePropertyAccess(userId, propertyId);
    const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, select: { name: true, type: true, floorLevel: true }, orderBy: [{ floorLevel: 'asc' }, { name: 'asc' }], take: 100 });
    return homeAccessibilityAnswer(rooms.map((room) => ({ name: room.name, type: room.type ? String(room.type) : null, floorLevel: room.floorLevel })));
  }
  const roomFocus = isRoomSummaryRequest(message);
  const completeRecordFocus = isCompleteHomeRecordRequest(message);
  // Someone who says "missing" gets what is missing, also when they came here by choosing "Review my home record and what is missing".
  const completenessFocus = isPropertyCompletenessRequest(message) || (!roomFocus && !completeRecordFocus && /\b(?:missing|incomplete)\b/i.test(message));
  const [access, overview, evaluation, property] = await Promise.all([
    ensurePropertyAccess(userId, propertyId),
    getPropertyRecordOverview(propertyId, userId, 'ASK'),
    evaluateFeatureContext(propertyId, userId, { featureKey: 'PROPERTY_RECORD_SUMMARY', operationKey: 'VIEW_SUMMARY' }),
    prisma.property.findUnique({
      where: { id: propertyId },
      select: {
        id: true, name: true, address: true, city: true, state: true, zipCode: true, dwellingType: true,
        propertyUse: true, occupancyStatus: true, propertySize: true, yearBuilt: true, bedrooms: true,
        bathrooms: true, occupantsCount: true, heatingType: true, coolingType: true, roofType: true,
        waterSource: true, sewerSystem: true, primaryHeatingFuel: true, stories: true, hasGarage: true,
        garageSpaces: true, purchasePriceCents: true, purchaseDate: true, hasHoa: true, hoaMonthlyCents: true,
        latestTaxYear: true, annualPropertyTaxCents: true, assessedValueCents: true, updatedAt: true,
      },
    }),
  ]);
  if (!property) throw new Error('Property not found.');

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

  const context = overview.context.status === 'AVAILABLE' ? overview.context : null;
  const completeness = context?.completeness;
  const percent = completeness?.completenessPercent ?? null;
  const rooms = overview.sections.rooms.status === 'AVAILABLE' ? overview.sections.rooms.data : null;
  const inventory = overview.sections.inventory.status === 'AVAILABLE' ? overview.sections.inventory.data : null;
  const documents = overview.sections.documents.status === 'AVAILABLE' ? overview.sections.documents.data : null;
  const household = overview.sections.household.status === 'AVAILABLE' ? overview.sections.household.data : null;
  const warranties = overview.sections.warranties.status === 'AVAILABLE' ? overview.sections.warranties.data : null;
  const timeline = overview.tools.homeTimeline.status === 'AVAILABLE' ? overview.tools.homeTimeline.data : null;
  const incompleteScopes = (completeness?.scopes ?? [])
    .filter((scope) => scope.completenessPercent < 100
      || scope.missingFactKeys.length > 0
      || scope.conflictedFactKeys.length > 0
      || scope.staleFactKeys.length > 0)
    .sort((left, right) => left.completenessPercent - right.completenessPercent || left.scope.localeCompare(right.scope));
  const completenessCounts = (completeness?.scopes ?? []).reduce((counts, scope) => ({
    missing: counts.missing + scope.missingFactKeys.length,
    conflicted: counts.conflicted + scope.conflictedFactKeys.length,
    stale: counts.stale + scope.staleFactKeys.length,
  }), { missing: 0, conflicted: 0, stale: 0 });
  const pendingDetailCount = completenessCounts.missing + completenessCounts.conflicted + completenessCounts.stale;
  const degradedSections = [
    rooms ? null : 'Rooms', inventory ? null : 'Inventory', documents ? null : 'Documents', household ? null : 'Household', context ? null : 'Property Context',
  ].filter((value): value is string => Boolean(value));
  const genericName = /^(?:main|primary|home|my home|house)$/i.test(property.name?.trim() ?? '');
  const propertyName = (!genericName && property.name?.trim()) || `${property.address}, ${property.city}`;

  const completenessBody = context
    ? percent === 100 && pendingDetailCount === 0
      ? `Nothing is missing. What is recorded is complete and current.${documents?.needsReviewCount ? ` This counts property details only: ${documents.needsReviewCount} document${documents.needsReviewCount === 1 ? ' is' : 's are'} still waiting for review.` : ''}`
      : `${[[completenessCounts.missing, 'missing'], [completenessCounts.conflicted, 'recorded two different ways'], [completenessCounts.stale, 'out of date']].filter(([count]) => Number(count) > 0).map(([count, words]) => `${count} ${words}`).join(', ') || 'Some details to check'}, across ${incompleteScopes.length} area${incompleteScopes.length === 1 ? '' : 's'} of your home. ${captureRequests.length ? 'The most useful one is ready to answer below.' : canImproveContext ? 'Choose an area below to fill it in.' : 'They are listed below.'}`
    : 'Ask couldn’t check your home’s details just now, so it can’t say which are missing. Try again in a moment.';
  const vagueOverview = !roomFocus && !completenessFocus && !completeRecordFocus;
  const factRows = (vagueOverview || completenessFocus) ? propertyOverviewFactRows(property, { includeOccupantCount: access.role === HouseholdRole.OWNER }) : [];
  const missingLine = vagueOverview ? propertyOverviewMissingLine(property) : null;
  const overdueTaskCount = vagueOverview
    ? await PropertyMaintenanceTaskService.getTasksForProperty(userId, propertyId, { includeCompleted: false })
      .then((tasks) => tasks.filter((task) => task.status !== MaintenanceTaskStatus.CANCELLED && task.nextDueDate && task.nextDueDate < new Date()).length)
      .catch(() => 0)
    : 0;
  const statusObservation = vagueOverview ? propertyOverviewStatusObservation(pendingDetailCount, overdueTaskCount) : null;
  // The recorded areas this overview can count without reading them again (a null is an area that could not be read, never zero).
  const recordAreaCounts = [rooms?.count, inventory?.totalCount, documents?.totalCount, warranties?.totalCount, timeline?.confirmedCount, household?.totalCount];
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'property-summary',
    title: roomFocus
      ? rooms
        ? `${rooms.count} room${rooms.count === 1 ? '' : 's'} recorded`
        : `Rooms for ${propertyName}`
      : completenessFocus
      ? percent != null
        ? `${propertyName}’s property details are ${percent}% complete`
        : `Here is what’s recorded for ${propertyName}`
      : completeRecordFocus
      ? `Browse ${propertyName}’s home record`
      : `${propertyName} at a glance`,
    body: roomFocus
      ? rooms
        ? access.role === HouseholdRole.VIEWER
          ? `Select a room to see the items recorded there. ${INVENTORY_ADD_ROLE_NOTE}`
          : 'Select a room to see its items, or add the first item to an empty room.'
        : 'Room details are temporarily unavailable for this home.'
      : completenessFocus
      ? `${completenessBody} This is about the home itself. Your rooms, items, documents and warranties are kept separately.`
      : completeRecordFocus
      ? 'Choose an area to continue in this conversation. Sections that need review appear first.'
      : statusObservation ?? '',
    tone: roomFocus ? (rooms ? 'DEFAULT' : 'CAUTION') : (completenessFocus || completeRecordFocus) && degradedSections.length ? 'CAUTION' : 'DEFAULT',
    // Browsing the record answers first (FRD v1.1 §1.2): how much is recorded, how complete it is, and what needs the homeowner, in two lines.
    ...(completeRecordFocus ? recordOverviewLines({ percent, counts: recordAreaCounts, pendingDetails: completenessCounts.missing + completenessCounts.conflicted + completenessCounts.stale, documentsNeedingReview: documents?.needsReviewCount ?? 0 }) : {}),
    // Ask links to no desktop property page (owner decision 2026-10-10); missing details are added through the area capture rows below.
    // The home itself can be complete while its items are not, so that is the next thing to look at.
    actions: completenessFocus && inventory?.totalCount ? [{ id: 'items-missing-details', label: 'See items missing details', message: 'Only show items with missing details', operationId: 'INVENTORY_LOOKUP', interactionType: 'START_WORKFLOW' as const, style: 'SECONDARY' as const }] : [],
  }];

  if (completenessFocus) {
    // IW-PRES-020 (FRD v1.91): the ring remains visible at 100%, where it becomes the positive completion state.
    const ring = completeness ? propertyCompletenessProgress(completeness, incompleteScopes, propertyId, canImproveContext) : null;
    if (ring) blocks.push(ring);
  }

  if (completeRecordFocus) {
    const open = (id: string, label: string, message: string, operationId: string) => [{
      id, label, message, operationId, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const,
    }];
    const count = (value: number | null, singular: string, plural = `${singular}s`) => value == null ? 'Temporarily unavailable' : `${value} ${value === 1 ? singular : plural}`;
    const propertyDetails = { id: 'profile', title: 'Property details', description: 'Structure, use, systems, safety and other home facts.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: pendingDetailCount > 0 ? `${pendingDetailCount} NEED REVIEW` : percent == null ? null : `${percent}% COMPLETE`, meta: [count(context?.knownFactCount ?? null, 'known fact')], actions: open('review-completeness', 'Review details', 'How complete is my home record?', 'PROPERTY_SUMMARY') };
    const documentRecords = { id: 'documents', title: 'Documents', description: 'Reports, receipts, permits and other records visible to you.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: documents?.needsReviewCount ? `${documents.needsReviewCount} NEED REVIEW` : null, meta: [count(documents?.totalCount ?? null, 'document')], actions: open('view-documents', 'View documents', 'Show my home records', 'DOCUMENT_LOOKUP') };
    const recordItems = [
      ...(documents?.needsReviewCount ? [documentRecords] : []),
      ...(pendingDetailCount > 0 ? [propertyDetails] : []),
      ...(pendingDetailCount === 0 ? [propertyDetails] : []),
      { id: 'rooms', title: 'Rooms', description: 'Rooms, floor placement, item counts and open maintenance.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: null, meta: [count(rooms?.count ?? null, 'room')], actions: open('view-rooms', 'View rooms', 'Show me my home by room.', 'PROPERTY_SUMMARY') },
      { id: 'inventory', title: 'Systems and inventory', description: 'Appliances, equipment and other recorded home items.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: null, meta: [count(inventory?.totalCount ?? null, 'item'), ...(inventory ? [`${inventory.verifiedCount} verified`] : [])], actions: open('view-inventory', 'View inventory', 'Show my home inventory', 'INVENTORY_LOOKUP') },
      ...(!documents?.needsReviewCount ? [documentRecords] : []),
      { id: 'warranties', title: 'Warranties', description: 'Recorded product and service coverage.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: null, meta: [count(warranties?.totalCount ?? null, 'warranty', 'warranties'), ...(warranties ? [`${warranties.activeCount} active`] : [])], actions: open('view-warranties', 'View warranties', 'Show my warranties', 'WARRANTY_LOOKUP') },
      { id: 'timeline', title: 'Home timeline', description: 'Confirmed changes, repairs and other home history.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: null, meta: [count(timeline?.confirmedCount ?? null, 'confirmed event')], actions: open('view-timeline', 'View timeline', 'Show my home timeline', 'HOME_TIMELINE_EVENTS') },
      { id: 'household', title: 'Household access', description: 'People who can access this home and their current roles.', entityType: 'PROPERTY_RECORD_SECTION', href: null, status: null, meta: [count(household?.totalCount ?? null, 'member')], actions: open('view-household', 'View household', 'Who has access to my home?', 'HOUSEHOLD_ACCESS') },
    ];
    blocks.push({
      type: 'GROUPED_LIST', id: 'property-record-index', title: 'Choose an area', filters: [],
      description: 'Each choice asks a focused follow-up here in Ask Cozy.',
      sections: [{ id: 'record-sections', title: 'Home record areas', count: recordItems.length, items: recordItems }],
      collection: collectionDescriptor({ sourceTotal: 7, fetchedCount: 7, sections: [{ items: Array.from({ length: 7 }) }], nextPageAvailable: false }),
      actions: [],
    });
  }

  if (roomFocus && rooms) {
      // IW-PRES-019 (FRD v1.79): the rooms render as a room map by stored floor level, even when no floor is recorded
      // (then with a hint); each room carries its recorded item count and open maintenance tasks.
      const anyFloor = rooms.items.slice(0, 50).some((room) => typeof room.floorLevel === 'number');
      const canManageRooms = access.role !== HouseholdRole.VIEWER;
      blocks.push({
        type: 'GROUPED_LIST', filters: [], id: 'property-rooms', title: 'Rooms',
        description: [
          rooms.count > 50
            ? 'Showing the first 50 room records. Open Rooms for the full collection.'
            : `Select a room in your home to see its items, open maintenance and saved details${canManageRooms ? ', or to change its name, type or floor' : ''}.`,
          rooms.items.length && !anyFloor ? `Floors aren't recorded yet${canManageRooms ? '; open a room to set its floor' : ''}.` : null,
        ].filter(Boolean).join(' '),
        // Rooms are reachable only through an explicit focused question now (P-2 dropped the vague-overview dump this used to be embedded in), so this is always the focused presentation.
        presentation: { pattern: 'ROOM_MAP', focused: true },
        sections: [{
          id: 'rooms', title: 'Recorded rooms', count: rooms.count,
          items: rooms.items.slice(0, 50).map((room) => {
            const facts = roomMapFacts(room._count);
            return {
              id: room.id, title: room.name, description: null, entityType: 'INVENTORY_ROOM', href: null, status: null, // Adding an item and correcting the room are separate declarations (review 2026-12-16); a viewer's
              // empty list is explicit, so the room detail can say who can add instead of hiding the button silently.
              actions: canManageRooms ? [inventoryAddItemToRoomRowAction(!room._count?.items), ...(roomRenameItemActions(true) ?? [])] : [],
              floorLevel: typeof room.floorLevel === 'number' ? room.floorLevel : null,
              countLabel: facts.countLabel,
              ...(facts.badgeLabel ? { badgeLabel: facts.badgeLabel, tone: 'CAUTION' as const } : {}),
              meta: [readablePropertyValue(room.type), facts.countLabel, ...(facts.badgeLabel ? [facts.badgeLabel] : []), `Updated ${humanDate(room.updatedAt) ?? 'date unavailable'}`],
            };
          }),
        }],
        collection: collectionDescriptor({ sourceTotal: rooms.count, fetchedCount: rooms.items.length, sections: [{ items: rooms.items.slice(0, 50) }], nextPageAvailable: false }),
        // No "Open Rooms" link: this is only ever reached through an explicit focused room question now, never embedded in a larger answer.
        actions: access.role !== HouseholdRole.VIEWER
          ? [{ id: 'add-room', label: 'Add a room', interactionType: 'START_WORKFLOW' as const, message: ROOM_ADD_MESSAGE, operationId: 'ROOM_CREATE', style: 'PRIMARY' as const }]
          : [],
      });
  }

  if (completenessFocus && incompleteScopes.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'property-completeness', title: 'Areas to fill in', listDensity: 'DENSE',
      sections: [{
        id: 'incomplete-scopes', title: 'Home details', count: incompleteScopes.length,
        ...(incompleteScopes.length > 3 ? { initialVisibleCount: 3 } : {}),
        items: incompleteScopes.map((scope) => ({
          id: scope.scope, title: PROPERTY_SCOPE_LABELS[scope.scope] ?? readablePropertyValue(scope.scope),
          description: completenessRowDescription(scope),
          meta: [
            scope.missingFactKeys.length ? `${scope.missingFactKeys.length} needed` : null,
            scope.conflictedFactKeys.length ? `${scope.conflictedFactKeys.length} recorded two different ways` : null,
            scope.staleFactKeys.length ? `${scope.staleFactKeys.length} out of date` : null,
          ].filter((value): value is string => value !== null),
          status: `${scope.completenessPercent}% COMPLETE`, href: null,
          entityType: 'PROPERTY_CONTEXT_AREA',
          actions: areaCaptureRowActions(scope.scope, canImproveContext, answerableUnmetCount(scope)),
        })),
      }],
      collection: collectionDescriptor({ sourceTotal: incompleteScopes.length, fetchedCount: incompleteScopes.length, sections: [{ items: incompleteScopes }], nextPageAvailable: false }),
      actions: [],
    });
  }

  if ((vagueOverview || completenessFocus) && factRows.length > 0) {
    blocks.push({
      type: 'TABLE', id: 'property-summary-facts', title: 'Home details',
      ...(vagueOverview && missingLine ? { description: missingLine } : {}),
      preferredPresentation: 'TABLE',
      columns: [{ key: 'detail', label: 'Detail' }, { key: 'recordedValue', label: 'Recorded value' }],
      rows: factRows,
      actions: canImproveContext ? [areaEditAction('CORE', 'Edit home details')] : [],
    });
  }

  const freshness = [
    { label: 'Core property record', source: 'Property', observedAt: property.updatedAt.toISOString() },
    ...(documents?.latest ? [{ label: 'Latest document', source: `Documents · ${documents.latest.title}`, observedAt: documents.latest.addedAt.toISOString() }] : []),
    ...(overview.tools.statusBoard.status === 'AVAILABLE' && overview.tools.statusBoard.data.updatedAt
      ? [{ label: 'Systems and inventory', source: 'Home Inventory', observedAt: overview.tools.statusBoard.data.updatedAt.toISOString() }]
      : []),
  ];
  if (!roomFocus) blocks.push({ type: 'EVIDENCE', id: 'property-summary-evidence', title: 'Record freshness', items: freshness });

  const permissionLimited = Boolean(activeRequirement && !canImproveContext);
  const limited = captureRequests.length > 0 || degradedSections.length > 0 || permissionLimited || pendingDetailCount > 0 || (percent != null && percent < 100);
  return {
    status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length
      ? 'PROPERTY_SUMMARY_CONTEXT_OPTIONAL'
      : permissionLimited
        ? 'PROPERTY_SUMMARY_CONTEXT_WRITE_PERMISSION_REQUIRED'
        : degradedSections.length
          ? 'PROPERTY_SUMMARY_PARTIAL'
          : pendingDetailCount > 0 || (percent != null && percent < 100)
            ? 'PROPERTY_SUMMARY_INCOMPLETE'
            : undefined,
    contextVersion: evaluation.contextVersion,
    // Never offer the generic maintenance follow-up: it is unrelated to completing the property record
    // and duplicates the capture card in completeness mode (handoff audit, FRD v1.167).
    followUp: null,
    captureRequests: completenessFocus ? captureRequests : [],
    blocks,
    suggestions: [],
  };
}

registerCapabilityHandler('property.summary', async (envelope) => propertySummaryResult(envelope.userId, envelope.propertyId!, envelope.message));



const AREA_SKIP_MARKER = '$skip';

const AREA_CAPTURE_MAX_SKIPPED = 200;
const AREA_BATCH_CAPTURE_KEY = 'PROPERTY_AREA_BATCH';

const AreaBatchEntrySchema = z.object({
  slot: z.string().regex(/^c\d+$/),
  requirementId: z.string().min(1).max(100),
  captureKey: z.string().min(1).max(100),
  factKeys: z.array(z.string().min(1).max(120)).min(1).max(20),
}).strict();




// Row actions: the eligible areas open the inline flow; the rooms and inventory rows reuse the existing Add actions.
export function areaCaptureRowActions(scope: string, canManage: boolean, unmetCount: number) {
  if (!canManage || unmetCount === 0) return undefined;
  const action = (id: string, label: string, message: string, operationId: string) => ({ id, label, message, style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId });
  if (isAreaCaptureScope(scope)) return [action(`fill-area-${scope.toLowerCase()}`, 'Add details', AREA_CAPTURE_MESSAGES[scope], 'PROPERTY_CONTEXT_AREA_CAPTURE')];
  if (scope === 'ROOMS') return [action('add-room-from-completeness', 'Add a room', ROOM_ADD_MESSAGE, 'ROOM_CREATE')];
  if (scope === 'INVENTORY') return [action('add-item-from-completeness', 'Add an item', INVENTORY_ADD_MESSAGE, 'INVENTORY_ITEM_CREATE')];
  return undefined;
}

const AreaCaptureStateSchema = z.object({
  areaScope: z.enum(PROPERTY_AREA_CAPTURE_SCOPES),
  skipFactKeys: z.array(z.string().max(120)).max(AREA_CAPTURE_MAX_SKIPPED).default([]),
  // Server-computed allowlist exclusions for a typed launch (packet D3): facts the flow must not ask. Never client-supplied and never
  // displayed as skipped; empty for the legacy message-routed launch, which keeps its previous behavior.
  excludedFactKeys: z.array(z.string().max(120)).max(AREA_CAPTURE_MAX_SKIPPED).default([]),
  sourceExecutionId: z.string().nullable().default(null),
  batch: z.array(AreaBatchEntrySchema).max(30).optional(),
  // The form holds what is recorded, to change it, not only what is missing.
  edit: z.boolean().default(false),
  areaCapture: z.object({ later: z.array(z.string().max(120)).max(AREA_CAPTURE_MAX_SKIPPED).default([]) }).optional().catch(undefined),
});

export function areaCaptureStateFrom(parametersJson: unknown): { scope: PropertyAreaCaptureScope; skipFactKeys: string[]; excludedFactKeys: string[]; sourceExecutionId: string | null; batch: z.infer<typeof AreaBatchEntrySchema>[]; edit: boolean; laterFactKeys: string[] } | null {
  const parsed = AreaCaptureStateSchema.safeParse(parametersJson);
  return parsed.success ? { scope: parsed.data.areaScope, skipFactKeys: parsed.data.skipFactKeys, excludedFactKeys: parsed.data.excludedFactKeys, sourceExecutionId: parsed.data.sourceExecutionId, batch: parsed.data.batch ?? [], edit: parsed.data.edit, laterFactKeys: parsed.data.areaCapture?.later ?? [] } : null;
}

/** The facts the question-choosing evaluator must leave out: the user's skips plus the server-owned exclusions. Every site that reproduces the question must use this. */
export const areaEffectiveSkip = (skip: ReadonlySet<string>, excluded: ReadonlySet<string>): string[] => [...new Set([...skip, ...excluded])];

const SingleAreaCaptureAnswerSchema = z.object({
  scope: z.enum(PROPERTY_AREA_CAPTURE_SCOPES),
  requirementId: z.string().min(1).max(100),
  captureKey: z.string().min(1).max(100),
  answer: z.record(z.string(), z.unknown()),
  expectedContextVersion: z.string().min(1).max(128),
  rows: z.array(z.object({ label: z.string(), value: z.string() })).max(40).default([]),
  areas: z.array(z.string()).max(10).default([]),
}).strict();

const BatchAreaCaptureAnswerSchema = z.object({
  scope: z.enum(PROPERTY_AREA_CAPTURE_SCOPES),
  expectedContextVersion: z.string().min(1).max(128),
  rows: z.array(z.object({ label: z.string(), value: z.string() })).max(80).default([]),
  areas: z.array(z.string()).max(10).default([]),
  captures: z.array(z.object({
    slot: z.string().regex(/^c\d+$/), requirementId: z.string().min(1).max(100), captureKey: z.string().min(1).max(100),
    answer: z.record(z.string(), z.unknown()), factKeys: z.array(z.string().min(1).max(120)).min(1).max(20),
  }).strict()).min(1).max(30),
  // Facts the form offered and the homeowner did not answer: stepped over when the reviewed answers are written.
  unanswered: z.array(z.string().max(120)).max(AREA_CAPTURE_MAX_SKIPPED).default([]),
  // The blanks and "not sure" answers that are not asked again straight after saving.
  later: z.array(z.string().max(120)).max(AREA_CAPTURE_MAX_SKIPPED).default([]),
}).strict();

export const AreaCaptureAnswerSchema = z.union([SingleAreaCaptureAnswerSchema, BatchAreaCaptureAnswerSchema]);

export function areaCaptureError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

async function areaBatchRequirements(propertyId: string, userId: string, scope: PropertyAreaCaptureScope, skip: Set<string>, excluded: ReadonlySet<string>, edit = false) {
  const requirements: Array<Awaited<ReturnType<typeof evaluateFeatureContext>>['requirements'][number]> = [];
  const steered = new Set(areaEffectiveSkip(skip, excluded));
  let contextVersion = '';
  for (let guard = 0; guard < AREA_CAPTURE_MAX_SKIPPED; guard += 1) {
    const evaluation = await evaluateFeatureContext(propertyId, userId, {
      featureKey: PROPERTY_AREA_CAPTURE_FEATURE, operationKey: PROPERTY_AREA_CAPTURE_OPERATION,
      operationInput: { scope, skipFactKeys: [...steered], ...(edit ? { edit: true } : {}) },
    });
    contextVersion ||= evaluation.contextVersion;
    if (evaluation.contextVersion !== contextVersion) throw areaCaptureError('ASK_CONTEXT_VERSION_CONFLICT', 'The home record changed while the area form was being prepared. Start again from the area.');
    const requirement = evaluation.requirements[0];
    if (!requirement || requirement.capture.inputSchema.type === 'RELATIONAL_SELECT_CREATE' || requirement.capture.inputSchema.type === 'RELATIONAL_UPDATE') break;
    requirements.push(requirement);
    const before = steered.size;
    requirement.capture.factKeys.forEach((key) => steered.add(key));
    if (steered.size === before) break;
  }
  return { requirements, contextVersion };
}

/** A schema problem reads as a list of issues in code; the homeowner gets a plain sentence. */
const answerProblem = (error: unknown): string => {
  const issues = (error as { issues?: Array<{ message?: string }> } | null)?.issues;
  return Array.isArray(issues) || !(error instanceof Error) ? 'Check this answer and try again.' : error.message;
};

/** What the form for these questions needs to know about the home: when it was built, and what public maps say about its address. */
async function areaHome(propertyId: string, requirements: AreaRequirement[]): Promise<AreaHome> {
  const asks = (test: (factKey: string) => boolean) => requirements.some((entry) => entry.capture.factKeys.some(test));
  const flood = asks((key) => key === 'location.inFloodZone');
  if (!flood && !asks((key) => NOT_BEFORE_THE_HOME.has(key))) return { notes: {}, yearBuilt: null };
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { address: true, city: true, state: true, zipCode: true, yearBuilt: true } });
  const note = flood ? floodNote(await floodAtAddress(property)) : null;
  return { notes: note ? { 'location.inFloodZone': note } : {}, yearBuilt: property?.yearBuilt ?? null };
}

function areaBatchRequest(scope: PropertyAreaCaptureScope, requirements: AreaRequirement[], contextVersion: string, home: AreaHome, currentAnswer?: Record<string, unknown>, edit = false): AskCaptureRequest {
  return {
    requirementId: `area-batch-${scope.toLowerCase()}`, captureKey: AREA_BATCH_CAPTURE_KEY,
    classification: 'WORKFLOW_INPUT',
    state: requirements.some((entry) => entry.state === 'CONFLICTED') ? 'CONFLICTED' : requirements.some((entry) => entry.state === 'STALE') ? 'STALE' : 'UNKNOWN',
    title: edit ? `Edit ${areaFormTitle(scope).toLowerCase()}` : areaFormTitle(scope), question: edit ? 'Change anything that’s different now.' : `Add the missing ${areaLabel(scope).toLowerCase()} details.`.replace('details details', 'details'),
    helpText: edit ? 'You will review only what changed before anything is saved.' : 'Fill in what you know and leave the rest blank. You will review everything once before anything is saved.',
    inputSchema: { type: 'GROUP', ...areaFormFields(scope, requirements, home) }, allowNotSure: !edit,
    // What was entered comes back with the review, so going back to the form never means starting over.
    ...(currentAnswer ?? edit ? { currentAnswer: currentAnswer ?? recordedAreaAnswers(requirements) } : {}),
    sensitivity: areaSensitivity(scope, requirements),
    destinationLabel: 'Used to update this area of your home record after one review', confirmationText: null,
    expectedContextVersion: contextVersion, presentation: 'FORM', skippable: false,
  };
}

export async function areaCapturePrompt(
  userId: string, propertyId: string, scope: PropertyAreaCaptureScope, skip: Set<string>, sourceExecutionId: string | null, notice?: string,
  excluded: ReadonlySet<string> = new Set(), edit = false,
): Promise<AskOperationResult> {
  const [batchResult, progress] = await Promise.all([
    areaBatchRequirements(propertyId, userId, scope, skip, excluded, edit),
    areaCaptureProgress(userId, propertyId, scope, skip, excluded),
  ]);
  const batch = batchResult.requirements.map((requirement, index) => ({ slot: `c${index}`, requirementId: requirement.requirementId, captureKey: requirement.capture.captureKey, factKeys: requirement.capture.factKeys }));
  const parameters = { areaScope: scope, skipFactKeys: [...skip], ...(excluded.size ? { excludedFactKeys: [...excluded] } : {}), sourceExecutionId, batch, ...(edit ? { edit } : {}) };
  const noticeBlock: AskPresentationBlock[] = notice ? [{ type: 'SUMMARY', id: 'area-capture-notice', title: notice, body: 'Nothing was saved. You can come back to it any time.', tone: 'DEFAULT', actions: [] }] : [];
  if (!batchResult.requirements.length) {
    return {
      status: 'ANSWERED', reasonCode: 'AREA_CAPTURE_NO_MORE_QUESTIONS', contextVersion: batchResult.contextVersion, parameters,
      blocks: [...noticeBlock, areaProgressBlock(propertyId, scope, progress, true, false, await otherAreasWithAskableFacts(userId, propertyId, scope))], suggestions: [],
    };
  }
  const request = areaBatchRequest(scope, batchResult.requirements, batchResult.contextVersion, await areaHome(propertyId, batchResult.requirements), undefined, edit);
  return {
    status: 'NEEDS_CONTEXT', reasonCode: 'AREA_CAPTURE_INPUT_REQUIRED', contextVersion: batchResult.contextVersion, parameters,
    blocks: [...noticeBlock, edit ? areaEditBlock(scope, false) : areaProgressBlock(propertyId, scope, progress, false, false)], captureRequests: [request], suggestions: [],
  };
}

export async function areaCaptureSubmitResult(
  userId: string, propertyId: string, scope: PropertyAreaCaptureScope, skip: Set<string>, sourceExecutionId: string | null,
  submitted: { requirementId: string; captureKey: string; answer: Record<string, unknown>; expectedContextVersion: string; sensitiveDataConfirmed: boolean },
  excluded: ReadonlySet<string> = new Set(), declaredBatch: z.infer<typeof AreaBatchEntrySchema>[] = [], edit = false,
): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) throw areaCaptureError('ASK_PERMISSION_REQUIRED', 'A contributor or owner is required to add home details.');
  if (submitted.captureKey === AREA_BATCH_CAPTURE_KEY) {
    if (submitted.requirementId !== `area-batch-${scope.toLowerCase()}` || !declaredBatch.length) throw areaCaptureError('ASK_CAPTURE_NOT_ACTIVE', 'This area form is no longer active. Start again from the area.');
    const current = await areaBatchRequirements(propertyId, userId, scope, skip, excluded, edit);
    if (current.contextVersion !== submitted.expectedContextVersion) throw areaCaptureError('ASK_CONTEXT_VERSION_CONFLICT', 'The home record changed while this area form was open. Start again from the area.');
    const currentBatch = current.requirements.map((requirement, index) => ({ slot: `c${index}`, requirementId: requirement.requirementId, captureKey: requirement.capture.captureKey, factKeys: requirement.capture.factKeys }));
    if (JSON.stringify(currentBatch) !== JSON.stringify(declaredBatch)) throw areaCaptureError('ASK_CAPTURE_NOT_ACTIVE', 'The details needed for this area changed. Start again from the area.');
    if (areaSensitivity(scope, current.requirements) !== 'STANDARD' && !submitted.sensitiveDataConfirmed) {
      throw areaCaptureError('ASK_CAPTURE_CONFIRMATION_REQUIRED', 'Confirm that you want to save this sensitive home information.');
    }
    const allowedInputKeys = new Set(current.requirements.map((_requirement, index) => `c${index}__value`));
    if (Object.keys(submitted.answer).some((key) => !allowedInputKeys.has(key))) throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', 'The area form contains fields that are no longer valid. Start again from the area.');
    const read = edit ? readAreaChanges(current.requirements, submitted.answer) : readAreaAnswers(current.requirements, submitted.answer);
    if (!read.answered.length) throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', edit ? 'Nothing has changed yet. Change a detail to continue.' : 'Answer at least one detail to continue.');
    const home = await areaHome(propertyId, current.requirements);
    const captures: Array<{ slot: string; requirementId: string; captureKey: string; answer: Record<string, unknown>; factKeys: string[] }> = [];
    const rows: Array<{ label: string; value: string }> = [];
    const areas = new Set<string>();
    const recorded = (factKey: string) => recordedAreaValue(current.requirements, factKey);
    read.answered.forEach(({ requirement, index, title, schema, value: sent, factKey: asked }) => {
      if (home.yearBuilt && typeof sent === 'number' && sent < home.yearBuilt && NOT_BEFORE_THE_HOME.has(asked)) {
        throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', `${title}: this home was built in ${home.yearBuilt}, so enter ${home.yearBuilt} or later.`);
      }
      const definition = getCaptureDefinition(requirement.capture.captureKey);
      const answer = { value: sent };
      try {
        normalizeAnswers(definition, answer, requirement.capture.allowNotSure).forEach(({ factKey, value }) => {
          rows.push({ label: title, value: edit ? `${recorded(asked) == null ? 'Not recorded' : areaValueDisplay(schema, recorded(asked))} → ${areaValueDisplay(schema, value)}` : areaValueDisplay(schema, value) });
          areas.add(areaLabel(areaOf(factKey)));
        });
      } catch (error) {
        throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', `${title}: ${answerProblem(error)}`);
      }
      captures.push({ slot: `c${index}`, requirementId: requirement.requirementId, captureKey: requirement.capture.captureKey, answer, factKeys: requirement.capture.factKeys });
    });
    const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { name: true, address: true, city: true } });
    const propertyName = (property?.name?.trim() && !/^(?:main|primary|home|my home|house)$/i.test(property.name.trim())) ? property.name.trim() : (property ? `${property.address}, ${property.city}` : 'This property');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    return {
      status: 'NEEDS_CONFIRMATION', reasonCode: 'AREA_CAPTURE_CONFIRMATION_REQUIRED', contextVersion: current.contextVersion,
      parameters: {
        areaScope: scope, skipFactKeys: [...skip], ...(excluded.size ? { excludedFactKeys: [...excluded] } : {}), sourceExecutionId, batch: declaredBatch, ...(edit ? { edit } : {}),
        areaCapture: { scope, expectedContextVersion: current.contextVersion, captures, rows, areas: [...areas], unanswered: read.unanswered, later: read.later },
        confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
      },
      blocks: [edit ? areaEditBlock(scope, false) : areaProgressBlock(propertyId, scope, await areaCaptureProgress(userId, propertyId, scope, skip, excluded), false, false)],
      confirmation: {
        confirmationId: `area-batch-${createHash('sha256').update(`${propertyId}:${scope}:${current.contextVersion}`).digest('hex').slice(0, 12)}-1`, version: 1,
        title: edit ? `Save ${rows.length === 1 ? 'this change' : `these ${rows.length} changes`} to your home record?` : `Save ${areaFormTitle(scope).toLowerCase()} to your home record?`,
        description: 'These are saved together to the shared home record only after you confirm.',
        fields: [{ label: 'Property', value: propertyName }, ...rows, ...(read.leftBlank.length ? [{ label: edit ? 'Left blank, so not changed' : 'Left blank for now', value: read.leftBlank.join(', ') }] : [])],
        editableFields: [], confirmLabel: edit ? 'Save changes' : 'Save area details', consentText: 'I authorize saving these details to the shared home record.', expiresAt: expiresAt.toISOString(),
      },
      captureRequests: [areaBatchRequest(scope, current.requirements, current.contextVersion, home, submitted.answer, edit)], suggestions: [],
    };
  }
  const evaluation = await evaluateFeatureContext(propertyId, userId, { featureKey: PROPERTY_AREA_CAPTURE_FEATURE, operationKey: PROPERTY_AREA_CAPTURE_OPERATION, operationInput: { scope, skipFactKeys: areaEffectiveSkip(skip, excluded) } });
  const active = evaluation.requirements[0];
  if (!active || active.requirementId !== submitted.requirementId || active.capture.captureKey !== submitted.captureKey) {
    throw areaCaptureError('ASK_CAPTURE_NOT_ACTIVE', 'This question is no longer the current one. Start again from the area.');
  }
  if (evaluation.contextVersion !== submitted.expectedContextVersion) {
    throw areaCaptureError('ASK_CONTEXT_VERSION_CONFLICT', 'The home record changed while this question was open. Start again from the area.');
  }
  const withSkipped = (): Set<string> => {
    if (skip.size + active.capture.factKeys.length > AREA_CAPTURE_MAX_SKIPPED) throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', 'Too many details were skipped in this session. Start again from the area.');
    return new Set([...skip, ...active.capture.factKeys]);
  };
  if (Object.keys(submitted.answer).length === 1 && submitted.answer[AREA_SKIP_MARKER] === true) {
    return areaCapturePrompt(userId, propertyId, scope, withSkipped(), sourceExecutionId, 'Skipped for now', excluded);
  }
  const definition = getCaptureDefinition(submitted.captureKey);
  if (definition.mode === 'RELATIONAL') throw areaCaptureError('ASK_CAPTURE_NOT_ACTIVE', 'This question cannot be answered here.');
  if (definition.sensitivity !== 'STANDARD' && !submitted.sensitiveDataConfirmed) {
    throw areaCaptureError('ASK_CAPTURE_CONFIRMATION_REQUIRED', 'Confirm that you want to save this sensitive home information.');
  }
  let answers: Array<{ factKey: string; value: unknown }>;
  try {
    answers = normalizeAnswers(definition, submitted.answer, active.capture.allowNotSure);
  } catch (error) {
    throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', error instanceof Error ? error.message : 'Check the answer and try again.');
  }
  if (!answers.length) throw areaCaptureError('ASK_CAPTURE_VALIDATION_ERROR', 'Answer at least one question, or skip it.');
  // "Not sure" for everything saves nothing: it is treated as a skip so the same question does not come straight back.
  if (answers.every(({ value }) => value === null || value === 'UNKNOWN')) {
    return areaCapturePrompt(userId, propertyId, scope, withSkipped(), sourceExecutionId, 'Marked not sure for this session', excluded);
  }
  const fieldSchemas: Array<{ factKey: string; label: string; schema: { type: string; [key: string]: unknown } }> = definition.mode === 'SCALAR'
    ? [{ factKey: definition.factKeys[0], label: definition.title, schema: definition.inputSchema as { type: string } }]
    : (definition.inputSchema.type === 'GROUP' ? definition.inputSchema.fields : []).map((field) => ({
      factKey: definition.answerBindings?.[field.key] ?? '', label: field.label, schema: field.inputSchema as { type: string },
    }));
  const rows = answers.map(({ factKey, value }) => {
    const field = fieldSchemas.find((candidate) => candidate.factKey === factKey);
    return { label: field?.label ?? definition.title, value: field ? areaValueDisplay(field.schema, value) : String(value) };
  });
  const areas = [...new Set(answers.map(({ factKey }) => areaLabel(getFactDefinition(factKey).scope)))];
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { name: true, address: true, city: true } });
  const propertyName = (property?.name?.trim() && !/^(?:main|primary|home|my home|house)$/i.test(property.name.trim())) ? property.name.trim() : (property ? `${property.address}, ${property.city}` : 'This property');
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const contextVersion = evaluation.contextVersion;
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'AREA_CAPTURE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      areaScope: scope, skipFactKeys: [...skip], ...(excluded.size ? { excludedFactKeys: [...excluded] } : {}), sourceExecutionId,
      areaCapture: { scope, requirementId: active.requirementId, captureKey: submitted.captureKey, answer: submitted.answer, expectedContextVersion: contextVersion, rows, areas },
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [areaProgressBlock(propertyId, scope, await areaCaptureProgress(userId, propertyId, scope, skip, excluded), false, false)],
    confirmation: {
      confirmationId: `area-capture-${createHash('sha256').update(`${propertyId}:${scope}:${active.requirementId}`).digest('hex').slice(0, 12)}-1`, version: 1,
      title: `Save "${definition.title}" to your home record?`,
      description: 'This saves the answer to the shared home record through Property Context, the same record the property page and recommendations read. Nothing is saved until you confirm.',
      fields: [{ label: 'Property', value: propertyName }, ...rows, { label: 'Areas updated', value: areas.join(', ') }],
      editableFields: [], confirmLabel: 'Save details', consentText: 'I authorize saving these details to the shared home record.', expiresAt: expiresAt.toISOString(),
    },
    // Kept so the answer can be changed and resubmitted before confirming.
    captureRequests: [{
      requirementId: active.requirementId, captureKey: submitted.captureKey, classification: 'WORKFLOW_INPUT', state: active.state,
      title: active.capture.title, question: active.capture.question, helpText: null, inputSchema: active.capture.inputSchema,
      currentAnswer: definition.mode === 'SCALAR' ? { value: answers[0]?.value ?? null } : Object.fromEntries(Object.entries(definition.answerBindings ?? {}).map(([key, factKey]) => [key, answers.find((answer) => answer.factKey === factKey)?.value ?? null])),
      allowNotSure: active.capture.allowNotSure, sensitivity: active.capture.sensitivity,
      destinationLabel: 'Used to prepare this answer; nothing is saved until you confirm', confirmationText: null, expectedContextVersion: contextVersion, skippable: true,
    }],
    suggestions: [],
  };
}
