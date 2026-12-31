// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { insuranceCoverageQuestionResult, insurancePoliciesResult } from './insurancePolicyCommands.handler';
import { insuranceCoverageQuestionOtherIntentPattern, insuranceCoverageQuestionPattern, insurancePoliciesOtherIntentPattern, insurancePoliciesPattern, insurancePolicyExpirySoonPattern } from '../support/insurancePolicyCommand';
import { HouseholdRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type AskCaptureRequest, type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { getCoverageReviewItems, type CoverageReviewGroup } from '../../coverageGap.service';
import { findCoverageComparison } from '../../coverageComparison.service';
import { COVERAGE_COMMAND_ACTION_IDS, COVERAGE_COMMAND_MESSAGES, COVERAGE_COMPARISON_ENTITY_TYPE, COVERAGE_PROPERTY_ENTITY_TYPE } from '../support/coverageCommand';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { COVERAGE_ITEM_ANALYSIS_ACTION_ID, COVERAGE_ITEM_ANALYSIS_MESSAGE } from '../support/coverageAnalysisRun';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { APIError } from '../../../middleware/error.middleware';
import { humanDate, money } from '../askFormatting';
import { ensurePropertyAccess, MAX_RESULT_ITEMS } from '../askHandlerSupport';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { EACH_ROOM_PATTERN } from '../support/inventoryRoomGrouping';
import { requestedRoomName, roomNameMatches } from '../support/roomScope';

const WHOLE_HOME_SECTION = 'Whole home';
// Acronym categories stay as written ("HVAC", not "Hvac").
const coverageCategoryLabel = (value: string): string => (/^[A-Z]{2,4}$/.test(value) ? value : value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' '));

// Browser run 2026-12-14 (RI-17): a question about incomplete or unclear coverage information.
export const INCOMPLETE_COVERAGE_PATTERN = /\b(?:incomplete|unclear|unknown|uncertain|not sure)\b[^.?!]*\bcoverage\b|\bcoverage\b[^.?!]*\b(?:incomplete|unclear|unknown|uncertain)\b|\bmissing coverage (?:info|information|details)\b/i;
export const MISSING_COVERAGE_PATTERN = /\b(?:missing|without|no)\s+(?:any\s+)?coverage\b|\bcoverage\s+(?:is\s+)?missing\b/i;

const COVERAGE_GROUP_LABELS: Record<CoverageReviewGroup, string> = {
  NO_COVERAGE: 'No coverage confirmed',
  COVERAGE_UNCLEAR: 'Coverage unclear',
  EXPIRED: 'Expired coverage',
  EXPIRING_SOON: 'Expiring within 90 days',
  EVIDENCE_MISSING: 'Evidence missing',
};

function coverageContextLabel(value: string): string {
  const labels: Record<string, string> = {
    ITEM_CONFIRMATION: 'item confirmation', RESPONSIBILITY: 'responsibility', INSTALLATION_YEAR: 'installation year',
    CONDITION: 'condition', REPLACEMENT_VALUE: 'replacement value', COVERAGE_EVIDENCE: 'coverage evidence',
  };
  return labels[value] ?? value.toLowerCase().replace(/_/g, ' ');
}

/** What the review found, said as what it means for the home: what has no current coverage on record, and what cannot be told yet. */
export function coverageReviewTitle(groups: readonly CoverageReviewGroup[]): string {
  const of = (...wanted: CoverageReviewGroup[]) => groups.filter((group) => wanted.includes(group)).length;
  const none = of('NO_COVERAGE', 'EXPIRED');
  const unclear = of('COVERAGE_UNCLEAR');
  const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
  if (none + unclear < groups.length) return `${items(groups.length)} to check for coverage`;
  if (!none) return `${items(unclear)} need${unclear === 1 ? 's' : ''} coverage details`;
  return `${items(none)} ${none === 1 ? 'has' : 'have'} no current coverage recorded${unclear ? `, and ${unclear} need${unclear === 1 ? 's' : ''} details` : ''}`;
}

async function coverageResult(userId: string, propertyId: string, message: string, inventoryItemId?: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  // "incomplete coverage information", "which items is coverage unclear for": the unclear state only, never confirmed gaps.
  const incompleteFocus = !inventoryItemId && INCOMPLETE_COVERAGE_PATTERN.test(message);
  const missingFocus = !inventoryItemId && !incompleteFocus && MISSING_COVERAGE_PATTERN.test(message);
  const allItems = await getCoverageReviewItems(propertyId, { includeAllIncomplete: incompleteFocus });
  const expiryFocus = /\b(?:expire|expiring|expiry|renewal)\b/i.test(message);
  const evidenceFocus = /\b(?:evidence|document|proof)\b/i.test(message);
  const largestFocus = /\b(?:largest|highest|biggest|most exposure|expensive|high[ -]?value)\b/i.test(message);
  const roomScope = inventoryItemId ? null : requestedRoomName(message, allItems.map((item) => item.roomName));
  const scopedItems = inventoryItemId
    ? allItems.filter((item) => item.inventoryItemId === inventoryItemId)
    : roomScope ? allItems.filter((item) => roomNameMatches(item.roomName, roomScope)) : allItems;
  const focused = (incompleteFocus
    ? scopedItems.filter((item) => item.group === 'COVERAGE_UNCLEAR')
    : missingFocus
      // A homeowner asking what is "missing coverage" needs both the confirmed
      // gaps and the records that cannot yet be judged. Keep the groups distinct
      // in the result instead of returning an empty list beside an "unclear" count.
      ? scopedItems.filter((item) => item.group === 'NO_COVERAGE' || item.group === 'COVERAGE_UNCLEAR')
    : expiryFocus
    ? scopedItems.filter((item) => item.group === 'EXPIRED' || item.group === 'EXPIRING_SOON')
    : evidenceFocus
      ? scopedItems.filter((item) => item.group === 'EVIDENCE_MISSING' || item.group === 'COVERAGE_UNCLEAR')
      : scopedItems)
    .sort((a, b) => largestFocus
      ? (b.exposureCents ?? -1) - (a.exposureCents ?? -1)
      : (a.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER));

  // A row action scopes the review to one exact item and deliberately reopens
  // its coverage editor. Unscoped reads retain the old minimum-path behavior:
  // only an unclear item asks for optional context.
  const captureCandidate = inventoryItemId
    ? focused.find((item) => item.inventoryItemId === inventoryItemId)
    : focused.find((item) => item.group === 'COVERAGE_UNCLEAR');
  const evaluation = captureCandidate
    ? await evaluateFeatureContext(propertyId, userId, {
      featureKey: 'COVERAGE_INTELLIGENCE', operationKey: 'ASSESS_ITEM_COVERAGE',
      operationInput: {
        inventoryItemId: captureCandidate.inventoryItemId,
        responsibilityScope: captureCandidate.responsibilityScope,
        hasDisclosedEstimate: captureCandidate.replacementValueSource === 'ESTIMATED',
        ...(inventoryItemId ? {
          editCoverageEvidence: true,
          preferredCaptureKey: 'INVENTORY_ITEM_COVERAGE_EVIDENCE',
        } : {}),
      },
    })
    : null;
  const activeRequirement = evaluation?.requirements[0];
  const canCapture = Boolean(inventoryItemId)
    && access.role !== HouseholdRole.VIEWER
    && activeRequirement
    && activeRequirement.capture.actionKey !== 'PERMISSION_REQUIRED';
  const captureRequests: AskCaptureRequest[] = canCapture ? [{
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
    destinationLabel: 'Saved to this item’s Home Inventory coverage record',
    confirmationText: 'Save this coverage information and rerun the review.',
    expectedContextVersion: evaluation.contextVersion,
  }] : [];

  const groupByRoom = EACH_ROOM_PATTERN.test(message);
  const grouped = new Map<string, typeof focused>();
  for (const item of focused) {
    // An item with no room is a whole-home item (roof, furnace, water heater), as the Inventory page and the add form call it.
    const key = groupByRoom ? item.roomName ?? WHOLE_HOME_SECTION : item.group;
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  const groupOrder: CoverageReviewGroup[] = ['NO_COVERAGE', 'COVERAGE_UNCLEAR', 'EXPIRED', 'EXPIRING_SOON', 'EVIDENCE_MISSING'];
  // Recorded rooms alphabetically, whole-home items last.
  const sectionKeys = groupByRoom ? [...grouped.keys()].sort((a, b) => Number(a === WHOLE_HOME_SECTION) - Number(b === WHOLE_HOME_SECTION) || a.localeCompare(b)) : groupOrder;
  const sections = sectionKeys.flatMap((group) => {
    const records = grouped.get(group) ?? [];
    if (!records.length) return [];
    return [{
      id: group.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title: groupByRoom ? group : COVERAGE_GROUP_LABELS[group as CoverageReviewGroup], count: records.length,
      items: records.slice(0, MAX_RESULT_ITEMS).map((item) => ({
        // An inventory item opens as the inline record (entityType), not as a link to the desktop inventory page.
        id: item.inventoryItemId, title: item.itemName, entityType: 'INVENTORY_ITEM', description: item.detail, status: item.group,
        meta: [
          item.roomName ?? (item.itemCategory ? coverageCategoryLabel(item.itemCategory) : null) ?? 'Home inventory',
          item.exposureCents == null
            ? 'Replacement value not recorded'
            : `${new Intl.NumberFormat('en-US', { style: 'currency', currency: item.currency, maximumFractionDigits: 0 }).format(item.exposureCents / 100)} to replace${item.replacementValueSource === 'ESTIMATED' ? ' (estimate)' : ''}`,
          item.expiryDate ? `${item.group === 'EXPIRED' ? 'Expired' : 'Expires'} ${humanDate(item.expiryDate)}` : null,
          item.coverageSources.length ? item.coverageSources.join(' + ') : 'No linked policy or warranty',
          item.missingContext.length ? `Needs: ${item.missingContext.map(coverageContextLabel).join(', ')}` : null,
        ].filter((value): value is string => Boolean(value)),
        href: null,
        actions: access.role === HouseholdRole.VIEWER ? undefined : [{
          id: 'edit-item-coverage',
          label: item.group === 'NO_COVERAGE' || item.group === 'COVERAGE_UNCLEAR' ? 'Add coverage' : 'Update coverage',
          message: `Update the coverage information for "${item.itemName}".`,
          style: 'PRIMARY' as const,
          interactionType: 'MUTATE_RECORD' as const,
          operationId: 'COVERAGE_GAPS' as const,
        }, ...(item.group === 'NO_COVERAGE' || item.group === 'EXPIRED' || item.group === 'EXPIRING_SOON' ? [{
          id: COVERAGE_ITEM_ANALYSIS_ACTION_ID, label: 'Is coverage worth it?', message: COVERAGE_ITEM_ANALYSIS_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const,
          operationId: 'COVERAGE_ANALYSIS_RUN' as const, actionId: COVERAGE_ITEM_ANALYSIS_ACTION_ID, entityType: 'INVENTORY_ITEM', entityId: item.inventoryItemId,
        }] : [])],
      })),
    }];
  });

  // A one-item review states that item's counts, not the whole home's.
  const unclearCount = scopedItems.filter((item) => item.group === 'COVERAGE_UNCLEAR').length;
  const focusedUnclearCount = focused.filter((item) => item.group === 'COVERAGE_UNCLEAR').length;
  const confirmedGapCount = scopedItems.filter((item) => item.group === 'NO_COVERAGE' || item.group === 'EXPIRED').length;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'coverage-summary',
    title: incompleteFocus
      ? focused.length ? `${focused.length} item${focused.length === 1 ? ' has' : 's have'} incomplete coverage information${roomScope ? ` in the ${roomScope}` : ''}` : `No item${roomScope ? ` in the ${roomScope}` : ''} has incomplete coverage information`
      : missingFocus && !confirmedGapCount && unclearCount
        ? `No confirmed coverage gaps; ${unclearCount} item${unclearCount === 1 ? ' needs' : 's need'} a coverage check`
        : focused.length ? coverageReviewTitle(focused.map((item) => item.group)) : 'No matching coverage issue was found',
    // Browser run 2026-12-28 (RI-17): an "incomplete coverage information" answer headed "1 item has incomplete coverage information in the Kitchen" while its
    // counts (and the card's badge, read from them) said "2 confirmed gaps" for the whole room. The counts now describe the items shown; confirmed gaps left out
    // by the focus are mentioned separately.
    body: incompleteFocus && scopedItems.length
      ? `0 confirmed missing or expired, ${focusedUnclearCount} unclear, and ${focused.filter((item) => item.group === 'EVIDENCE_MISSING').length} missing supporting evidence among the items shown.${confirmedGapCount ? ` ${confirmedGapCount} other item${confirmedGapCount === 1 ? ' has' : 's have'} confirmed missing or expired coverage${roomScope ? ` in the ${roomScope}` : ''} and ${confirmedGapCount === 1 ? 'is' : 'are'} not shown here.` : ''} Unknown records remain separate from confirmed gaps.`
      : scopedItems.length
      ? `${confirmedGapCount} confirmed missing or expired, ${unclearCount} unclear, and ${scopedItems.filter((item) => item.group === 'EVIDENCE_MISSING').length} missing supporting evidence. Unknown records remain separate from confirmed gaps.`
      : 'No material item-level issue is surfaced from the recorded inventory, policies, warranties, responsibilities, and evidence. This is a record review—not a guarantee that every loss is covered.',
    tone: confirmedGapCount || unclearCount ? 'CAUTION' : focused.length ? 'DEFAULT' : 'POSITIVE',
    // The result below is already the canonical coverage review. Corrections
    // are collected through its inline capture request, so a second primary
    // action must not abandon the conversation for the inventory desktop.
    actions: [],
  }];
  if (sections.length) blocks.push({
    type: 'GROUPED_LIST', filters: [], id: 'coverage-groups', title: 'Coverage review',
    description: `${incompleteFocus ? 'Showing items whose coverage information is incomplete; confirmed gaps are not included. ' : missingFocus ? 'Confirmed gaps and items that still need a coverage check are shown separately. ' : expiryFocus ? 'Showing expired and soon-to-expire records. ' : evidenceFocus ? 'Showing unclear records and missing evidence. ' : ''}Managed-elsewhere and coverage-not-required items are excluded.`,
    sections,
    collection: collectionDescriptor({ sourceTotal: focused.length, fetchedCount: focused.length, sections, nextPageAvailable: false }),
    actions: [],
  });
  if (focused.length) blocks.push({
    type: 'EVIDENCE', id: 'coverage-evidence', title: 'Sources and freshness',
    items: focused.slice(0, 30).map((item) => ({
      label: item.itemName,
      source: item.coverageSources.length ? `Home Inventory + ${item.coverageSources.join(' + ')}` : 'Home Inventory coverage record',
      observedAt: item.updatedAt.toISOString(),
    })),
  });
  blocks.push({
    type: 'BOUNDARY', id: 'coverage-boundary', title: 'A record review, not a coverage decision',
    body: 'A linked policy or warranty does not prove a particular loss is covered. Review current terms, exclusions, limits, deductibles, and authoritative documents with the provider before relying on protection.',
    severity: 'INFO', suggestions: [],
  });

  return {
    status: captureRequests.length || focusedUnclearCount ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length
      ? 'COVERAGE_CONTEXT_OPTIONAL'
      : access.role === HouseholdRole.VIEWER && focusedUnclearCount
        ? 'COVERAGE_CONTEXT_WRITE_PERMISSION_REQUIRED'
        : focusedUnclearCount ? 'COVERAGE_STATUS_UNCLEAR' : undefined,
    contextVersion: evaluation?.contextVersion ?? createHash('sha256').update(JSON.stringify(allItems.map((item) => ({ id: item.inventoryItemId, group: item.group, updatedAt: item.updatedAt })))).digest('hex'),
    parameters: captureCandidate ? {
      inventoryItemId: captureCandidate.inventoryItemId,
      responsibilityScope: captureCandidate.responsibilityScope,
      hasDisclosedEstimate: captureCandidate.replacementValueSource === 'ESTIMATED',
      // The edit form was opened with these two, which is what makes the coverage-evidence requirement active for an item that already
      // records coverage. The submit must evaluate with the same input, or it finds the requirement "no longer active".
      ...(inventoryItemId ? { editCoverageEvidence: true, preferredCaptureKey: 'INVENTORY_ITEM_COVERAGE_EVIDENCE' } : {}),
    } : undefined,
    captureRequests,
    blocks,
    suggestions: [],
  };
}

// Ask Cozy Stage 3, Phase 7 (implementation plan §13; FRD §31
// coverage/insurance candidate). Distinct from COVERAGE_GAPS above --
// per-inventory-item coverage confirmation -- this reads the per-policy
// CoverageComparison (current verified policy vs. alternative options/
// quotes, equivalence status, and any recorded KEEP/CHANGE/SHOP/DEFER/
// PROFESSIONAL_REVIEW decision), through findCoverageComparison -- the same
// read-only lookup getCoverageComparisonWorkspace's own GET route makes. It
// never creates a comparison (that is the explicit getOrCreateCoverageComparison).
// Deliberately read-only: addCoverageComparisonOption (attach a quote/
// term) and recordCoverageDecision are both document/quote-dependent,
// stateful, multi-step writes, out of scope for this first slice.
//
// authorizeProperty inside coverageComparison.service.ts is a raw
// homeownerProfile.userId===userId check -- NOT resolvePropertyAccess,
// so it has no household-role gradient (verified by reading the service
// directly, not assumed equivalent to PropertySaleCaseService.getCase's
// own requireAccess, which Seller Prep's handler relies on to skip a
// redundant check). ensurePropertyAccess is therefore called first here,
// exactly like coverageResult above, to enforce this operation's own
// VIEWER role floor for the household; a legitimate non-owner household
// member who clears that check but is then rejected by the narrower
// authorizeProperty gets a disclosed BLOCKED result below, not a raw 404.
const COVERAGE_COMPARISON_EQUIVALENCE_LABELS: Record<string, string> = {
  BASELINE: 'Current policy',
  EQUIVALENT: 'Equivalent protection',
  NON_EQUIVALENT: 'Different protection',
  INDETERMINATE: 'Not enough confirmed facts to tell',
  MIXED: 'Mixed across options',
};

const COVERAGE_COMPARISON_DECISION_LABELS: Record<string, string> = {
  KEEP: 'Keep current policy',
  CHANGE: 'Switch policy',
  SHOP: 'Keep shopping',
  DEFER: 'Deferred decision',
  PROFESSIONAL_REVIEW: 'Requested professional review',
};

function coverageComparisonPremiumMeta(option: { annualPremium: unknown; currency: string }): string | null {
  if (option.annualPremium == null) return null;
  const amount = typeof option.annualPremium === 'number' ? option.annualPremium : Number(option.annualPremium);
  if (!Number.isFinite(amount)) return null;
  return option.currency === 'USD' ? `${money(amount)}/yr` : `${amount.toFixed(0)} ${option.currency}/yr`;
}

// IW-PRES-016 (FRD v1.86): two to four coverage options (the current policy and its alternatives) as a comparison
// strip; one option, or five and more, stay a grouped list. The premium is declared as an amount so bars are drawn when
// every option is in one currency, but no option is badged or marked leading: the cheapest premium is not the better
// policy when the protection differs, and that is what the equivalence status says.
export function coverageComparisonStrip(
  options: Array<{
    id: string; label: string; optionType: string; carrierName: string | null; annualPremium: unknown; currency: string;
    equivalenceStatus: string; materialUnknownsJson?: unknown; tradeoffsJson?: unknown;
  }>,
): Extract<AskPresentationBlock, { type: 'COMPARISON' }> | null {
  if (options.length < 2 || options.length > 4) return null;
  const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  const amountOf = (option: { annualPremium: unknown; currency: string }) => {
    if (option.annualPremium == null) return null;
    const value = typeof option.annualPremium === 'number' ? option.annualPremium : Number(option.annualPremium);
    return Number.isFinite(value) && value >= 0 && /^[A-Za-z]{3}$/.test(option.currency) ? { value, currency: option.currency.toUpperCase() } : null;
  };
  return {
    type: 'COMPARISON', id: 'coverage-comparison-options', title: 'Options',
    description: 'Your current verified policy alongside any alternative quotes or policy terms compared against it. A lower premium is not a better policy when the protection differs.',
    options: options.map((option) => {
      const baseline = option.optionType === 'CURRENT_POLICY';
      const unknowns = count(option.materialUnknownsJson);
      const tradeoffs = count(option.tradeoffsJson);
      const equivalence = COVERAGE_COMPARISON_EQUIVALENCE_LABELS[option.equivalenceStatus] ?? option.equivalenceStatus;
      const premium = coverageComparisonPremiumMeta(option);
      return {
        id: option.id, label: option.label, summary: baseline ? 'Your current verified policy' : option.carrierName ?? null,
        amount: amountOf(option),
        attributes: [
          { label: 'Annual premium', value: premium ?? 'Premium not recorded', tone: premium ? 'DEFAULT' as const : 'CAUTION' as const },
          { label: 'Protection compared with current', value: equivalence,
            tone: baseline ? 'DEFAULT' as const : option.equivalenceStatus === 'EQUIVALENT' ? 'POSITIVE' as const : 'CAUTION' as const },
          ...(baseline ? [] : [
            { label: 'Differences found', value: tradeoffs ? `${tradeoffs} ${tradeoffs === 1 ? 'difference' : 'differences'}` : 'None recorded', tone: tradeoffs ? 'CAUTION' as const : 'DEFAULT' as const },
            { label: 'Facts to confirm', value: unknowns ? `${unknowns} unconfirmed` : 'None', tone: unknowns ? 'CAUTION' as const : 'DEFAULT' as const },
          ]),
        ],
        actions: [],
      };
    }),
    actions: [],
  };
}

async function coverageComparisonStatusResult(userId: string, propertyId: string, canChange = false, isOwner = false): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);

  // Household access is enforced by the comparison service itself; a failure is reported as the error it is, never as an "owner-only" answer.
  const result = await findCoverageComparison(propertyId, userId);

  if (result.state === 'BASELINE_REQUIRED') {
    return {
      status: 'NOT_APPLICABLE',
      reasonCode: 'COVERAGE_COMPARISON_BASELINE_REQUIRED',
      blocks: [{
        type: 'SUMMARY',
        id: 'coverage-comparison-baseline-required',
        title: 'No verified policy on file yet',
        body: isOwner
          ? 'Coverage comparison needs a confirmed current policy before it can compare anything against it. Upload your declarations page, confirm the details read from it, then compare again.'
          : 'Coverage comparison needs a confirmed current policy before it can compare anything against it. The home record’s owner can upload the declarations page.',
        tone: 'DEFAULT',
        actions: isOwner
          ? [{ id: 'coverage-policy-upload', label: 'Upload a declarations page', interactionType: 'OPEN_FILE_INTAKE' as const, intakeKind: 'INSURANCE_POLICY' as const, style: 'PRIMARY' as const }]
          : [],
      }],
      suggestions: [],
    };
  }

  if (result.state === 'NOT_STARTED' || !result.comparison) {
    return {
      status: 'NOT_APPLICABLE',
      reasonCode: 'COVERAGE_COMPARISON_NOT_STARTED',
      blocks: [{
        type: 'SUMMARY',
        id: 'coverage-comparison-not-started',
        title: 'No coverage comparison started yet',
        body: canChange
          ? 'The policy you confirmed is on file, but no comparison against it has been started. Start one to line quotes or other policy terms up against it.'
          : 'The policy you confirmed is on file, but no comparison against it has been started. A contributor or owner can start one.',
        tone: 'DEFAULT',
        actions: canChange ? [{
          id: COVERAGE_COMMAND_ACTION_IDS.START, label: 'Start a comparison', interactionType: 'START_WORKFLOW' as const, message: COVERAGE_COMMAND_MESSAGES.START,
          operationId: 'COVERAGE_COMMAND' as const, entityType: COVERAGE_PROPERTY_ENTITY_TYPE, entityId: propertyId, style: 'PRIMARY' as const,
        }] : [],
      }],
      suggestions: [],
    };
  }

  const comparison = result.comparison;
  const currentOption = comparison.options.find((option) => option.optionType === 'CURRENT_POLICY') ?? null;
  const alternativeOptions = comparison.options.filter((option) => option.optionType !== 'CURRENT_POLICY');
  const latestDecision = comparison.decisions[0] ?? null;

  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY',
    id: 'coverage-comparison-summary',
    title: latestDecision
      ? `Decision recorded: ${COVERAGE_COMPARISON_DECISION_LABELS[latestDecision.decision] ?? latestDecision.decision}`
      : alternativeOptions.length
        ? `${alternativeOptions.length} option${alternativeOptions.length === 1 ? '' : 's'} compared against your current policy`
        : 'Only your current policy is on file',
    body: latestDecision
      ? `Decided ${humanDate(latestDecision.decidedAt)}${latestDecision.rationale ? `: “${latestDecision.rationale}”` : '.'}`
      : alternativeOptions.length
        ? `Overall status: ${COVERAGE_COMPARISON_EQUIVALENCE_LABELS[comparison.equivalenceStatus] ?? comparison.equivalenceStatus}.`
        : canChange
          ? `Add a quote from a document on your home records to line it up against your current coverage${isOwner ? ', or record a keep, shop or decide-later decision' : '; an owner can record the final keep, shop or decide-later decision'}. Adding another verified policy term is not currently available in Ask.`
          : 'Adding a quote or another policy term to compare against your current coverage is not currently available in Ask; an owner can record a keep, shop or decide-later decision.',
    tone: latestDecision ? 'POSITIVE' : alternativeOptions.length ? 'DEFAULT' : 'DEFAULT',
    actions: canChange && !latestDecision && comparison.status === 'DRAFT' ? [{
      id: COVERAGE_COMMAND_ACTION_IDS.ADD_QUOTE, label: 'Add a quote', interactionType: 'START_WORKFLOW' as const, message: COVERAGE_COMMAND_MESSAGES.ADD_QUOTE,
      operationId: 'COVERAGE_COMMAND' as const, entityType: COVERAGE_COMPARISON_ENTITY_TYPE, entityId: comparison.id, style: alternativeOptions.length ? 'SECONDARY' as const : 'PRIMARY' as const,
    }, ...(isOwner ? [{
      id: COVERAGE_COMMAND_ACTION_IDS.DECIDE, label: 'Record my decision', interactionType: 'START_WORKFLOW' as const, message: COVERAGE_COMMAND_MESSAGES.DECIDE,
      operationId: 'COVERAGE_COMMAND' as const, entityType: COVERAGE_COMPARISON_ENTITY_TYPE, entityId: comparison.id, style: alternativeOptions.length ? 'PRIMARY' as const : 'SECONDARY' as const,
    }] : [])] : [],
  }];

  const allOptions = currentOption ? [currentOption, ...alternativeOptions] : alternativeOptions;
  const strip = coverageComparisonStrip(allOptions);
  if (strip) blocks.push(strip);
  else if (allOptions.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [],
      id: 'coverage-comparison-options',
      title: 'Options',
      description: 'Your current verified policy alongside any alternative quotes or policy terms compared against it.',
      sections: [{
        id: 'coverage-comparison-options-all',
        title: 'Options',
        count: allOptions.length,
        items: allOptions.slice(0, 20).map((option) => ({
          id: option.id,
          title: option.label,
          description: option.carrierName ?? null,
          meta: [
            COVERAGE_COMPARISON_EQUIVALENCE_LABELS[option.equivalenceStatus] ?? option.equivalenceStatus,
            coverageComparisonPremiumMeta(option),
          ].filter((value): value is string => Boolean(value)),
          status: option.equivalenceStatus,
          href: null,
        })),
      }],
      collection: collectionDescriptor({ sourceTotal: allOptions.length, fetchedCount: allOptions.length, sections: [{ items: allOptions.slice(0, 20) }], nextPageAvailable: false }),
      actions: [],
    });
  }

  return {
    status: 'ANSWERED',
    reasonCode: latestDecision
      ? 'COVERAGE_COMPARISON_DECIDED'
      : alternativeOptions.length ? 'COVERAGE_COMPARISON_HAS_OPTIONS' : 'COVERAGE_COMPARISON_BASELINE_ONLY',
    contextVersion: createHash('sha256').update(JSON.stringify({
      id: comparison.id, status: comparison.status, equivalenceStatus: comparison.equivalenceStatus,
      optionIds: comparison.options.map((option) => option.id), decisionId: latestDecision?.id ?? null,
    })).digest('hex'),
    blocks,
    suggestions: [],
  };
}

registerCapabilityHandler('coverage.review', async (envelope) => insuranceCoverageQuestionPattern.test(envelope.message) && !insuranceCoverageQuestionOtherIntentPattern.test(envelope.message) && !envelope.launchContext?.entityId
  ? insuranceCoverageQuestionResult(envelope.userId, envelope.propertyId!, envelope.message)
  : ((insurancePoliciesPattern.test(envelope.message) && !insurancePoliciesOtherIntentPattern.test(envelope.message)) || insurancePolicyExpirySoonPattern.test(envelope.message)) && !envelope.launchContext?.entityId
  ? insurancePoliciesResult(envelope.userId, envelope.propertyId!)
  : coverageResult(
  envelope.userId,
  envelope.propertyId!,
  envelope.message,
  envelope.launchContext?.entityType === 'INVENTORY_ITEM' ? envelope.launchContext.entityId : null,
));

registerCapabilityHandler('coverage.comparison-status', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return coverageComparisonStatusResult(envelope.userId, envelope.propertyId!, access.role !== 'VIEWER', access.role === 'OWNER');
});
