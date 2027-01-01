// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HOA_COMMAND_ACTION_IDS, HOA_COMMAND_MESSAGES, HOA_PROPERTY_ENTITY_TYPE } from '../support/hoaComplianceCommand';
import { hoaComplianceService } from '../../hoaCompliance.service';
import { parseTargetDate } from '../support/targetDate';
import { HouseholdRole } from '@prisma/client';
import { type AskCaptureRequest, type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationId, type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { HomeSavingsService } from '../../homeSavings.service';
import { HiddenAssetService } from '../../hiddenAssets.service';
import { savingsBenefitsUnifiedService } from '../../savingsBenefitsUnified.service';
import { ownershipCostReadModelService, type OwnershipCostCurrentLens } from '../../ownershipCosts/ownershipCostReadModel.service';
import { ownershipCostChangeService } from '../../ownershipCosts/ownershipCostChange.service';
import { ownershipCostForecastService } from '../../ownershipCosts/ownershipCostForecast.service';
import { ownershipCostVariabilityService } from '../../ownershipCosts/ownershipCostVariability.service';
import { ownershipCostDecisionService } from '../../ownershipCosts/ownershipCostDecision.service';
import type { OwnershipCostCategory } from '../../ownershipCosts/ownershipCost.contract';
import { humanDate, money } from '../askFormatting';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { prisma } from '../../../lib/prisma';
import {
  SAVINGS_AVAILABLE_ENTITY_TYPE, SAVINGS_COMMAND_ACTION_IDS, SAVINGS_COMMAND_MESSAGES, SAVINGS_IN_PROGRESS_ENTITY_TYPE, type SavingsCommandKind,
} from '../support/savingsBenefitCommand';
import { OWNERSHIP_COST_ACTION_IDS, OWNERSHIP_COST_COMMAND_MESSAGE } from '../support/ownershipCostConstants';
import { linkedRecordsByEntity, type LinkedRecordRef } from '../../entityLinkedRecords.service';
import { EXPENSE_ACTION_IDS, EXPENSE_CATEGORY_FOR_OWNERSHIP_CATEGORY, EXPENSE_CATEGORY_LABELS, type ExpenseCategory } from '../support/expenseCommand';
import { costRecordRows, costRecordsCategory, costRecordsName } from '../support/ownershipCostRecords';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { SAVINGS_COMMAND_ACTION_IDS as RECURRING_ACTION_IDS, SAVINGS_COMMAND_MESSAGES as RECURRING_MESSAGES, RECURRING_ROW_ACTION_LABELS, SAVINGS_BENEFITS_SCAN_ENTITY_ID, SAVINGS_BENEFITS_SCAN_ENTITY_TYPE, recurringRowActionKinds } from '../support/savingsBenefitCommand';
import { SAVINGS_RECURRING_ALL, SAVINGS_RECURRING_CATEGORIES, SAVINGS_RECURRING_LABELS, SAVINGS_RECURRING_CATEGORY_ENTITY_TYPE, formatPlanAmount, savingsRecurringRow, type SavingsRecurringCategory } from '../support/savingsRecurringSetup';

const homeSavingsService = new HomeSavingsService();

const hiddenAssetService = new HiddenAssetService();

const UTILITY_BENEFIT_CATEGORIES = new Set(['UTILITY_INCENTIVE', 'ENERGY_CREDIT']);

export function isUtilitySavingsMessage(message: string): boolean {
  return /\butilit(?:y|ies)\b/i.test(message);
}

export function isUtilitySavingsItem(family: string, category: string): boolean {
  return family === 'RECURRING_COST'
    ? category === 'ELECTRICITY_GAS'
    : family === 'BENEFIT' && UTILITY_BENEFIT_CATEGORIES.has(category);
}

function savingsValue(value: number | null, currency: string, basis: string): string | null {
  if (value == null) return null;
  const amount = currency === 'USD'
    ? money(value)
    : `${currency} ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)}`;
  const suffix = basis === 'MONTHLY' ? '/month' : basis === 'ANNUAL' ? '/year' : basis === 'ONE_TIME' ? ' one-time' : '';
  return `${amount}${suffix}`;
}

type SavingsListSection = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number];
type SavingsRelatedPointer = { domain: string; summary: string };
type SavingsRealizedTotals = Pick<Awaited<ReturnType<typeof savingsBenefitsUnifiedService.getUnified>>['totals'], 'realizedValueByCurrency' | 'verifiedValueByCurrency' | 'exclusionConflicts'>;

// The contract allows 100 rows per section; a section keeps its true count and "Show more" discloses beyond the first screen.
const SAVINGS_SECTION_ROW_LIMIT = 100;
const SAVINGS_INITIAL_VISIBLE = 8;

const RELATED_SAVINGS_DOMAINS: Record<string, { title: string; label: string; message: string; operationId: AskOperationId }> = {
  PROPERTY_TAX: { title: 'Property tax opportunity', label: 'Review property tax opportunity', message: 'Review my property-tax appeal readiness.', operationId: 'PROPERTY_TAX_APPEAL_READINESS' },
  COVERAGE: { title: 'Coverage and premium review', label: 'Review coverage gaps', message: 'Show my current coverage gaps.', operationId: 'COVERAGE_GAPS' },
  REFINANCE: { title: 'Mortgage refinance review', label: 'Review refinance opportunity', message: 'Review my current refinance analysis.', operationId: 'REFINANCE_ANALYSIS' },
};

/** Each related decision carries its own action, so the row and the step that opens it stay together. */
export function savingsRelatedItems(related: readonly SavingsRelatedPointer[]) {
  return related.map((item) => {
    const domain = RELATED_SAVINGS_DOMAINS[item.domain] ?? RELATED_SAVINGS_DOMAINS.REFINANCE;
    return {
      id: `related-${item.domain}`,
      title: domain.title,
      description: item.summary,
      // What a gap could cost is not money that can be saved, and is not counted as a saving.
      meta: [item.domain === 'COVERAGE' ? 'A possible cost, not a saving' : 'Review this estimate separately before deciding'],
      status: 'RELATED',
      href: null,
      actions: [{
        id: `review-${item.domain.toLowerCase().replace(/_/g, '-')}-opportunity`, label: domain.label, message: domain.message,
        operationId: domain.operationId, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const,
      }],
    };
  });
}

type SavingsSectionInput = { items: readonly unknown[]; count: number };

/**
 * Only the categories that have records are listed: an empty category is a line of text, not a card, so the answer is the savings picture and not four empty
 * lists. `savingsEmptyCategories` names what has nothing recorded. Related decisions are a pointer strip, shown only when present.
 */
export function savingsLifecycleSections(input: {
  recurring: SavingsSectionInput; benefits: SavingsSectionInput; inProgress: SavingsSectionInput; realized: SavingsSectionInput; related: SavingsSectionInput;
}): SavingsListSection[] {
  const section = (id: string, title: string, source: SavingsSectionInput): SavingsListSection => {
    const items = source.items.slice(0, SAVINGS_SECTION_ROW_LIMIT) as SavingsListSection['items'];
    return {
      id, title, count: source.count, items,
      ...(items.length > SAVINGS_INITIAL_VISIBLE ? { initialVisibleCount: SAVINGS_INITIAL_VISIBLE } : {}),
    };
  };
  return [
    section('recurring', 'Recurring-cost opportunities', input.recurring),
    section('benefits', 'Benefits and rebates to review', input.benefits),
    section('in-progress', 'Already in progress', input.inProgress),
    section('realized', 'Recorded realized savings', input.realized),
    section('related', 'Other money decisions to review', input.related),
  ].filter((entry) => entry.count > 0);
}

/** The desktop's four lifecycle categories that have nothing recorded, in desktop order, so a missing one is named rather than hidden. */
export function savingsEmptyCategories(input: { recurring: number; benefits: number; inProgress: number; realized: number }): string[] {
  return [
    ...(input.recurring === 0 ? ['recurring-cost opportunities'] : []),
    ...(input.benefits === 0 ? ['benefits and rebates'] : []),
    ...(input.inProgress === 0 ? ['work in progress'] : []),
    ...(input.realized === 0 ? ['realized savings'] : []),
  ];
}
export const savingsEmptyCategoriesSentence = (empty: readonly string[]) => (empty.length
  ? `Nothing is recorded yet for ${empty.length === 1 ? empty[0] : `${empty.slice(0, -1).join(', ')} or ${empty[empty.length - 1]}`}.`
  : null);

/**
 * The savings answer in one line and what to do about it. A plan with no price, or none at all, is named, because until it is there nothing can be found for it.
 * Only a home whose costs were compared is told that no saving was found.
 */
export function savingsAnswerLines(input: { categories: ReadonlyArray<{ category: { key: string }; account?: { monthlyAmount?: number | null } | null }>; best: number; available: number; analyzed: boolean }): { headline: string; supportLine: string } {
  const byKey = new Map(input.categories.map((entry) => [entry.category.key, entry]));
  const waiting = SAVINGS_RECURRING_CATEGORIES.filter((key) => byKey.get(key)?.account?.monthlyAmount == null).map((key) => SAVINGS_RECURRING_LABELS[key]);
  const total = SAVINGS_RECURRING_CATEGORIES.length; const ready = total - waiting.length;
  const names = waiting.map((name) => name.toLowerCase());
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const needed = waiting.length ? `Add what you pay for ${list} to check ${waiting.length === 1 ? 'it' : 'them'} too.` : '';
  if (input.best > 0) return { headline: `You could save about ${money(input.best)} a year`, supportLine: `That is the best single estimate, not a total.${needed ? ` ${needed}` : ''}` };
  if (input.available > 0) return { headline: `${input.available} ${input.available === 1 ? 'way' : 'ways'} to save ${input.available === 1 ? 'is' : 'are'} ready to review`, supportLine: needed || 'Each one is an estimate to check before you decide.' };
  if (!ready) return { headline: 'Add a bill to start finding savings', supportLine: `None of your ${total} recurring costs can be compared yet. ${needed.replace(' too.', '.')}` };
  const compared = `${ready} of your ${total} recurring costs ${ready === 1 ? 'has' : 'have'} a price to compare`;
  return input.analyzed
    ? { headline: 'No savings found so far', supportLine: `${compared}.${needed ? ` ${needed}` : ''}` }
    : { headline: 'Your costs haven’t been compared yet', supportLine: `${compared}. Check for savings below.` };
}

/** The numbers the answer is about, as tiles above the detail. Only tiles with data are shown, and fewer than two is not a row. */
export function savingsHeadlineMetrics(input: { potentialAnnualSavings: number; availableCount: number; inProgressCount: number; realizedCount: number }): AskPresentationBlock | null {
  const metrics = [
    ...(input.potentialAnnualSavings > 0 ? [{ label: 'Best recurring estimate', value: `${money(input.potentialAnnualSavings)}/year`, detail: 'The highest single net estimate, not a sum', tone: 'POSITIVE' as const }] : []),
    ...(input.availableCount > 0 ? [{ label: 'Ready to review', value: String(input.availableCount), detail: input.availableCount === 1 ? 'opportunity or benefit' : 'opportunities and benefits', tone: 'DEFAULT' as const }] : []),
    ...(input.inProgressCount > 0 ? [{ label: 'In progress', value: String(input.inProgressCount), detail: 'actions you started', tone: 'DEFAULT' as const }] : []),
    ...(input.realizedCount > 0 ? [{ label: 'Realized', value: String(input.realizedCount), detail: input.realizedCount === 1 ? 'recorded outcome' : 'recorded outcomes', tone: 'DEFAULT' as const }] : []),
  ];
  return metrics.length >= 2 ? { type: 'METRIC_ROW', id: 'savings-headline', title: 'At a glance', metrics } : null;
}

/** "Scan for benefits" the first time and "Re-scan" after, as the desktop labels it; the primary action while the home has never been scanned. */
export function benefitsScanAction(hasScanned: boolean) {
  return {
    id: RECURRING_ACTION_IDS.SCAN, label: hasScanned ? 'Re-scan for benefits' : 'Scan for benefits', message: RECURRING_MESSAGES.SCAN, operationId: 'SAVINGS_BENEFIT_COMMAND' as const,
    interactionType: 'START_WORKFLOW' as const, style: hasScanned ? 'SECONDARY' as const : 'PRIMARY' as const,
    entityType: SAVINGS_BENEFITS_SCAN_ENTITY_TYPE, entityId: SAVINGS_BENEFITS_SCAN_ENTITY_ID,
  };
}

/**
 * The recurring costs the desktop tab sets up, always listed so the way to start is on the answer: each of the four with the saved plan or "Not set up", and a
 * Set up or Update action for the home's primary owner; a Check action once any plan is saved. Utility focus lists electricity and gas only.
 */
export function savingsRecurringSetupBlock(
  categories: ReadonlyArray<{ category: { key: string }; status: string; account?: any; topOpportunity?: any }>,
  options: { utilityFocus: boolean; canChange: boolean },
): AskPresentationBlock | null {
  if (!options.canChange) return null;
  const byKey = new Map(categories.map((entry) => [entry.category.key, entry]));
  const keys = SAVINGS_RECURRING_CATEGORIES.filter((key) => !options.utilityFocus || key === 'ELECTRICITY_GAS');
  const items = keys.map((key: SavingsRecurringCategory) => {
    const { hasPlan, fromRecord, ...row } = savingsRecurringRow(key, byKey.get(key) ?? null, { money: formatPlanAmount, date: (value) => humanDate(new Date(value)) ?? null });
    // A plan that lives on a linked policy or warranty record is read from there, so the row offers no edit that would change nothing.
    if (fromRecord) {
      return row.status === 'PRICE_NEEDED' && key === 'HOME_WARRANTY' ? { ...row, actions: [{
        id: 'savings-open-warranties', label: 'Open my warranties', message: 'Show my warranties', operationId: 'WARRANTY_LOOKUP' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const,
      }] } : row;
    }
    return {
      ...row, entityType: SAVINGS_RECURRING_CATEGORY_ENTITY_TYPE,
      actions: [{
        id: RECURRING_ACTION_IDS.PLAN, label: hasPlan ? 'Update plan' : 'Set up plan', message: RECURRING_MESSAGES.PLAN, operationId: 'SAVINGS_BENEFIT_COMMAND' as const,
        interactionType: 'MUTATE_RECORD' as const, style: hasPlan ? 'SECONDARY' as const : 'PRIMARY' as const, entityType: SAVINGS_RECURRING_CATEGORY_ENTITY_TYPE, entityId: key,
      }],
    };
  });
  const anyPlan = keys.some((key) => byKey.get(key)?.account);
  return {
    type: 'GROUPED_LIST', filters: [], id: 'savings-recurring-setup', title: 'Your recurring costs',
    description: 'Add what you pay now and Ask compares it with benchmarks for your area. These are estimates, not quotes.',
    sections: [{ id: 'recurring-setup', title: 'Costs to compare', count: items.length, items: items as any }],
    actions: anyPlan ? [{
      id: RECURRING_ACTION_IDS.CHECK, label: 'Check for savings', message: RECURRING_MESSAGES.CHECK, operationId: 'SAVINGS_BENEFIT_COMMAND' as const,
      interactionType: 'START_WORKFLOW' as const, style: 'SECONDARY' as const, entityType: SAVINGS_RECURRING_CATEGORY_ENTITY_TYPE, entityId: SAVINGS_RECURRING_ALL,
    }] : [],
  };
}

/** Desktop's realized-value safeguards: totals per currency with the independently verified amount, and the overlapping-program caution. */
export function savingsRealizedSafeguardBlocks(totals: SavingsRealizedTotals): AskPresentationBlock[] {
  const currencies = Object.keys(totals.realizedValueByCurrency);
  if (currencies.length === 0) return [];
  const blocks: AskPresentationBlock[] = [{
    type: 'METRIC_ROW', id: 'savings-realized-totals', title: 'Recorded received value',
    description: 'Grouped by currency; amounts in different currencies are never added together.',
    metrics: currencies.slice(0, 6).map((currency) => ({
      label: currency,
      value: savingsValue(totals.realizedValueByCurrency[currency], currency, 'UNKNOWN') ?? '',
      detail: `${savingsValue(totals.verifiedValueByCurrency[currency] ?? 0, currency, 'UNKNOWN')} independently verified`,
      tone: 'DEFAULT' as const,
    })),
  }];
  if (totals.exclusionConflicts.length > 0) {
    const sets = totals.exclusionConflicts.length;
    blocks.push({
      type: 'SUMMARY', id: 'savings-exclusion-conflicts', title: 'Check overlapping programs', tone: 'CAUTION', actions: [],
      body: `You have realized value recorded on ${sets === 1 ? 'a pair' : `${sets} sets`} of programs normally treated as mutually exclusive. The total above still includes every recorded amount — worth double-checking with each program that both are actually valid together.`,
    });
  }
  return blocks;
}

async function savingsOpportunitiesResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const realizedFocus = /\b(realized|received|already saved)\b/i.test(message);
  const paybackFocus = /\b(?:fastest|shortest|best) payback\b/i.test(message);
  const utilityFocus = isUtilitySavingsMessage(message);
  const [access, homeSavings, benefits, unified, context] = await Promise.all([
    ensurePropertyAccess(userId, propertyId),
    homeSavingsService.getSummary(propertyId, userId),
    hiddenAssetService.getMatchesForProperty(propertyId, userId, {}, { trackView: false }),
    savingsBenefitsUnifiedService.getUnified(propertyId, userId),
    evaluateFeatureContext(propertyId, userId, { featureKey: 'HOME_SAVINGS', operationKey: 'RUN_ANALYSIS' }),
  ]);

  const activeRequirement = context.requirements[0];
  const canImproveContext = access.role !== HouseholdRole.VIEWER;
  // FRD v1.323: saving, dismissing and following up an opportunity is a contributor's change to the primary owner's record (the canonical service's own boundary).
  const canChangeSavings = canImproveContext
    && Boolean(await (prisma as any).property.findFirst({ where: { id: propertyId, homeownerProfile: { userId } }, select: { id: true } }));
  const savingsAction = (kind: SavingsCommandKind, label: string, style: 'PRIMARY' | 'SECONDARY' | 'QUIET') => ({
    id: SAVINGS_COMMAND_ACTION_IDS[kind], label, message: SAVINGS_COMMAND_MESSAGES[kind], operationId: 'SAVINGS_BENEFIT_COMMAND' as const, interactionType: 'MUTATE_RECORD' as const, style,
  });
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
    expectedContextVersion: context.contextVersion,
  }] : [];

  const recurringAll = homeSavings.categories
    .filter(({ category }) => !utilityFocus || category.key === 'ELECTRICITY_GAS')
    .filter((category) => category.topOpportunity && category.status === 'FOUND_SAVINGS')
    .map(({ category, topOpportunity }) => {
      const opportunity = topOpportunity!;
      const annual = opportunity.netAnnualSavings ?? opportunity.estimatedAnnualSavings;
      return {
        id: `recurring-${opportunity.id}`,
        title: opportunity.headline,
        description: opportunity.detail,
        meta: [
          category.label,
          annual == null ? null : `Estimated ${money(annual)}/year after modeled switching cost`,
          opportunity.confidence === 'HIGH' ? 'High confidence' : `${opportunity.confidence.toLowerCase()} confidence`,
          opportunity.offerSourceKind === 'ADDRESS_QUALIFIED' ? 'Address-qualified source' : 'Benchmark estimate',
          opportunity.estimatedPaybackMonths == null ? null : `Estimated payback ${opportunity.estimatedPaybackMonths} months`,
        ].filter((value): value is string => Boolean(value)),
        status: opportunity.status,
        href: null,
        entityType: SAVINGS_AVAILABLE_ENTITY_TYPE,
        actions: canChangeSavings ? [
          ...recurringRowActionKinds(String(opportunity.status)).map((kind) => savingsAction(kind, RECURRING_ROW_ACTION_LABELS[kind], kind === 'DISMISS' ? 'QUIET' : 'SECONDARY')),
        ] : [],
        paybackMonths: opportunity.estimatedPaybackMonths,
      };
    })
    .sort((left, right) => (left.paybackMonths ?? Number.POSITIVE_INFINITY) - (right.paybackMonths ?? Number.POSITIVE_INFINITY));
  const recurring = recurringAll
    .map(({ paybackMonths: _paybackMonths, ...item }) => item);

  const scopedBenefitMatches = benefits.matches.filter((match) => !utilityFocus || UTILITY_BENEFIT_CATEGORIES.has(String(match.category)));
  const reviewedBenefits = scopedBenefitMatches.map((match) => {
    const value = match.estimatedValue != null
      ? savingsValue(match.estimatedValue, match.currency, match.benefitPeriod)
      : match.estimatedValueMin != null || match.estimatedValueMax != null
        ? `${match.currency} ${match.estimatedValueMin ?? 0}–${match.estimatedValueMax ?? 'unknown'}`
        : null;
    return {
      id: `benefit-${match.id}`,
      title: match.programName,
      description: match.description,
      meta: [value ? `Estimated ${value}` : 'Value not quantified', match.eligibilityLabel, match.sourceLabel, match.freshnessNote].filter((value): value is string => Boolean(value)),
      status: match.status,
      href: null,
      entityType: SAVINGS_AVAILABLE_ENTITY_TYPE,
      actions: canChangeSavings ? [
        ...(String(match.status) === 'DETECTED' ? [savingsAction('SAVE', 'Save for later', 'SECONDARY')] : []),
        ...(['DETECTED', 'VIEWED'].includes(String(match.status)) ? [savingsAction('DISMISS', 'Dismiss', 'QUIET')] : []),
      ] : [],
    };
  });

  const scopedInProgress = unified.inProgress.filter((item) => !utilityFocus || isUtilitySavingsItem(item.family, item.category));
  const inProgress = scopedInProgress.map((item) => ({
    id: `progress-${item.family}-${item.id}`,
    title: item.title,
    description: item.explanation,
    meta: [
      item.family === 'BENEFIT' ? 'Benefit or rebate' : 'Recurring-cost savings',
      savingsValue(item.estimatedValue, item.currency, item.estimatedValueBasis),
      item.deadline ? `Deadline ${humanDate(new Date(item.deadline))}` : null,
    ].filter((value): value is string => Boolean(value)),
    status: item.statusLabel,
    href: null,
    entityType: SAVINGS_IN_PROGRESS_ENTITY_TYPE,
    actions: canChangeSavings && item.canonicalAction?.state === 'STARTED' ? [
      savingsAction('OUTCOME', 'Record what happened', 'PRIMARY'), savingsAction('STOP', 'Stop pursuing', 'QUIET'),
    ] : [],
  }));

  const scopedRealized = unified.realized.filter((item) => !utilityFocus || isUtilitySavingsItem(item.family, item.category));
  const realized = scopedRealized.map((item) => ({
    id: `realized-${item.family}-${item.id}`,
    title: item.title,
    description: item.explanation,
    meta: [
      savingsValue(item.realizedValue, item.currency, item.estimatedValueBasis) ?? 'Recorded value not quantified',
      item.verificationState ? `${item.verificationState.toLowerCase()} outcome` : 'Homeowner-recorded outcome',
    ],
    status: 'REALIZED',
    href: null,
  }));

  const scopedRelated = utilityFocus ? [] : unified.relatedOpportunities;
  const related = savingsRelatedItems(scopedRelated);

  const availableCount = recurringAll.length + scopedBenefitMatches.length;
  const hasAnyResult = availableCount + scopedInProgress.length + scopedRealized.length + related.length > 0;
  const neverAnalyzed = !homeSavings.propertyContextVersion && benefits.summary.lastScanAt === null;
  const emptyCategories = savingsEmptyCategories({ recurring: recurringAll.length, benefits: scopedBenefitMatches.length, inProgress: scopedInProgress.length, realized: scopedRealized.length });
  const realizedTotal = unified.totals.realizedValueTotal;
  const realizedCurrency = unified.totals.realizedValueCurrency;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'savings-summary',
    title: utilityFocus
      ? availableCount > 0
        ? `${availableCount} utility savings ${availableCount === 1 ? 'opportunity is' : 'opportunities are'} ready to review`
        : hasAnyResult
          ? 'Here is the current utility savings picture for this home'
          : 'No utility savings opportunity is currently recorded'
      : realizedFocus
      ? unified.totals.realizedCount === 0
        ? 'No realized savings outcome is recorded yet'
        : realizedTotal != null && realizedCurrency
          ? `${unified.totals.realizedCount} realized outcome${unified.totals.realizedCount === 1 ? '' : 's'} totaling ${savingsValue(realizedTotal, realizedCurrency, 'UNKNOWN')}`
          : `${unified.totals.realizedCount} realized savings outcome${unified.totals.realizedCount === 1 ? ' is' : 's are'} recorded across one or more currencies`
      : paybackFocus && recurring[0]
        ? `${recurring[0].title} has the shortest recorded payback estimate`
      : homeSavings.potentialAnnualSavings > 0
      ? `The strongest recorded recurring-cost opportunity is about ${money(homeSavings.potentialAnnualSavings)} per year`
      : availableCount > 0
        ? `${availableCount} savings ${availableCount === 1 ? 'opportunity is' : 'opportunities are'} ready to review`
        : neverAnalyzed
          ? 'Savings analysis has not been completed for this home yet'
          : hasAnyResult
            ? 'Here is the current savings picture for this home'
            : 'No current savings opportunity is recorded—not the same as zero savings',
    body: utilityFocus
      ? hasAnyResult
        ? 'This view is limited to electricity and gas savings, utility incentives, energy credits, and their recorded outcomes. Unrelated insurance, property-tax, and refinance decisions are excluded.'
        : 'No electricity or gas saving, utility incentive, or energy credit is currently recorded. This does not mean no utility savings exist. Utility-bill review requires the Energy Audit, which is not yet available inside Ask.'
      : realizedFocus
      ? unified.totals.realizedCount === 0
        ? 'Realized value is counted only after a benefit or saving is recorded as received; estimates and actions in progress are kept separate.'
        : 'These savings or benefits were recorded as received. Verification labels distinguish homeowner-reported values from independently verified ones.'
      : paybackFocus && recurring[0]
        ? `Its ${recurring[0].meta.find((item) => item.startsWith('Estimated payback'))?.toLowerCase() ?? 'payback estimate is available in Savings and Benefits'}. Payback uses modeled switching friction and is not a provider guarantee.`
      : homeSavings.potentialAnnualSavings > 0
      ? `This is the highest single net annual estimate, not a sum across categories. Ask also found ${reviewedBenefits.length} reviewed benefit or rebate match${reviewedBenefits.length === 1 ? '' : 'es'}, ${inProgress.length} item${inProgress.length === 1 ? '' : 's'} in progress, and ${realized.length} recorded realized outcome${realized.length === 1 ? '' : 's'}. Estimates are not provider quotes or eligibility guarantees.`
      : neverAnalyzed
        ? `${canChangeSavings ? 'No savings analysis has been run for this home yet. Set up a recurring cost below or scan for benefits to start one.' : 'No savings analysis has been run for this home yet. The home’s primary owner can set one up.'} Ask will not infer that no savings exist from an empty record.`
        : hasAnyResult
          ? 'Estimates are planning signals. Realized value counts only after a saving or benefit is recorded as received.'
          : `${savingsEmptyCategoriesSentence(emptyCategories) ?? 'Nothing is recorded yet.'} That is not the same as zero savings.`,
    ...(utilityFocus || realizedFocus || paybackFocus || !canChangeSavings ? {} : savingsAnswerLines({ categories: homeSavings.categories as any, best: homeSavings.potentialAnnualSavings, available: availableCount, analyzed: Boolean(homeSavings.propertyContextVersion) })),
    tone: (utilityFocus ? availableCount > 0 : homeSavings.potentialAnnualSavings > 0 || availableCount > 0) ? 'POSITIVE' : 'DEFAULT',
    // Scanning for benefits is the primary owner's step; the answer offers it for the savings picture, not for a results-only question (realized, payback).
    actions: canChangeSavings && !realizedFocus && !paybackFocus ? [benefitsScanAction(benefits.summary.lastScanAt != null)] : [],
  }];

  const headline = hasAnyResult && !utilityFocus && !realizedFocus && !paybackFocus
    ? savingsHeadlineMetrics({ potentialAnnualSavings: homeSavings.potentialAnnualSavings, availableCount, inProgressCount: scopedInProgress.length, realizedCount: scopedRealized.length })
    : null;
  if (headline) blocks.push(headline);
  // The way to start sits on the answer itself, not only after something is recorded; paybackFocus and realizedFocus are about results, so they omit it.
  const recurringSetup = !realizedFocus && !paybackFocus ? savingsRecurringSetupBlock(homeSavings.categories as any, { utilityFocus, canChange: canChangeSavings }) : null;
  if (recurringSetup) blocks.push(recurringSetup);
  // A home that has never been analyzed keeps the explicit "not completed" state; an analyzed home lists what it has and names what is empty.
  if (hasAnyResult || !neverAnalyzed) {
    const sections = savingsLifecycleSections({
      recurring: { items: recurring, count: recurringAll.length },
      benefits: { items: reviewedBenefits, count: scopedBenefitMatches.length },
      inProgress: { items: inProgress, count: scopedInProgress.length },
      realized: { items: realized, count: scopedRealized.length },
      related: { items: related, count: scopedRelated.length },
    });
    const sourceTotal = recurringAll.length + scopedBenefitMatches.length + scopedInProgress.length + scopedRealized.length + scopedRelated.length;
    // The canonical totals are not utility-scoped, so the utility lens omits them rather than show an unrelated sum.
    if (!utilityFocus && scopedRealized.length > 0) blocks.push(...savingsRealizedSafeguardBlocks(unified.totals));
    if (sections.length > 0) blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'savings-opportunity-groups', title: utilityFocus ? 'Utility savings' : 'By category',
      description: utilityFocus
        ? 'Only utility-related estimates and outcomes are shown. Available estimates are planning signals, not provider quotes.'
        : savingsEmptyCategoriesSentence(emptyCategories),
      sections,
      collection: collectionDescriptor({ sourceTotal, fetchedCount: sourceTotal, sections, nextPageAvailable: false }),
      actions: [],
    });
  }

  const evidenceItems = [
    ...reviewedBenefits.slice(0, 5).map((item, index) => ({
      label: item.title,
      source: scopedBenefitMatches[index]?.sourceLabel ?? 'Reviewed Savings and Benefits registry',
      observedAt: scopedBenefitMatches[index]?.lastVerifiedAt ?? scopedBenefitMatches[index]?.lastEvaluatedAt ?? null,
    })),
    ...(homeSavings.propertyContextVersion ? [{ label: 'Recurring-cost comparison', source: 'Home Savings analysis', observedAt: homeSavings.updatedAt }] : []),
  ];
  if (evidenceItems.length) blocks.push({ type: 'EVIDENCE', id: 'savings-evidence', title: 'Sources and freshness', items: evidenceItems });

  const unsupportedInventoryCapture = canImproveContext && activeRequirement?.capture.inputSchema.type === 'RELATIONAL_SELECT_CREATE';
  const permissionLimited = Boolean(activeRequirement && !canImproveContext);
  return {
    status: captureRequests.length || unsupportedInventoryCapture || permissionLimited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length
      ? 'SAVINGS_CONTEXT_OPTIONAL'
      : unsupportedInventoryCapture
        ? 'SAVINGS_INVENTORY_SETUP_AVAILABLE'
        : permissionLimited
          ? 'SAVINGS_CONTEXT_WRITE_PERMISSION_REQUIRED'
          : undefined,
    contextVersion: context.contextVersion,
    captureRequests,
    blocks,
    suggestions: [],
  };
}

function ownershipCostLens(message: string): OwnershipCostCurrentLens {
  return /\b(?:cash outflow|out[ -]of[ -]pocket|including (?:the )?mortgage principal|total (?:cash|paid|payment)|monthly payment)\b/i.test(message)
    ? 'CASH_OUTFLOW'
    : 'OPERATING_EXPENSE';
}

const ownershipViewMessages = {
  current: 'Show my current ownership costs',
  changes: 'What changed in my ownership costs?',
  forecast: 'What may change in my ownership costs?',
  variability: 'Help me plan an ownership cost buffer',
} as const;

function ownershipView(message: string): keyof typeof ownershipViewMessages {
  if (/\b(?:what may change|forecast|future|forward|scenario|scenarios|horizon|will\s+(?:increase|change|rise|grow)|next\s+\d+\s+years?)\b/i.test(message)) return 'forecast';
  if (/\b(?:what changed|changes?|increased?|decreased?|different)\b/i.test(message)) return 'changes';
  if (/\b(?:plan (?:a )?buffer|buffer|variability|volatile|volatility|cash cushion)\b/i.test(message)) return 'variability';
  return 'current';
}

const viewAction = (key: keyof typeof ownershipViewMessages, label: string) => ({
  id: `ownership-cost-view-${key}`,
  label,
  message: ownershipViewMessages[key],
  operationId: 'OWNERSHIP_COSTS' as const,
  interactionType: 'CONVERSATION_CONTINUE' as const,
  style: 'SECONDARY' as const,
});

function ownershipViewSwitcher(active: keyof typeof ownershipViewMessages): AskPresentationBlock {
  const definitions = [
    ['current', 'Current cost', 'Recorded cost, completeness and evidence.'],
    ['changes', 'What changed', 'Compare observed periods and review material changes.'],
    ['forecast', 'What may change', 'See forward ranges, drivers and saved scenarios.'],
    ['variability', 'Plan a buffer', 'Review observed variability and planning buffers.'],
  ] as const;
  return {
    type: 'GROUPED_LIST', id: 'ownership-cost-views', title: 'Explore ownership costs',
    description: 'Continue with any part of the Ownership Costs workspace without leaving this conversation.', filters: [],
    sections: [{ id: 'ownership-cost-view-options', title: 'Views', count: definitions.length, items: definitions.map(([key, title, description]) => ({
      id: key, entityType: 'OWNERSHIP_COST_VIEW', title, description,
      status: key === active ? 'CURRENT' : undefined, meta: [],
      actions: key === active ? undefined : [viewAction(key, title)],
    })) }], actions: [],
  };
}

// Ownership Costs builds every grouped-list section from a complete in-memory result. Declare that producer fact in one place so
// every view (current, changes, forecast and variability) uses the same exact collection semantics.
function withOwnershipCollections(result: AskOperationResult): AskOperationResult {
  return {
    ...result,
    blocks: result.blocks.map((block) => {
      if (block.type !== 'GROUPED_LIST' || block.collection) return block;
      const sourceTotal = block.sections.reduce((sum, section) => sum + section.count, 0);
      return { ...block, collection: collectionDescriptor({ sourceTotal, fetchedCount: sourceTotal, sections: block.sections, nextPageAvailable: false }) };
    }),
  };
}

/** What would put a missing cost into the total, in the words the website uses for it. */
const MISSING_COST_HINTS: Partial<Record<OwnershipCostCategory, string>> = {
  PROPERTY_TAX: 'Add your latest property tax bill or assessment to include annual taxes.',
  INSURANCE: 'Link your homeowners policy or annual premium to include coverage costs.',
  HOA: 'Add your HOA dues, or say this home has no HOA.',
  UTILITIES: 'Add electric, gas, water or internet bills.',
  RECURRING_HOME_SERVICE: 'Add lawn, pest, pool or cleaning services you pay for.',
  ROUTINE_MAINTENANCE: 'Add upkeep that repeats, with what it costs.',
};

/**
 * The same totals in one plain line each. A total that leaves costs out names them: "$154 per month" that was only the insurance read as
 * what the home costs (phone check 2026-12-31). The title and body stay as they are; the website reads its figures from their words.
 */
export function ownershipCostLines(input: { monthly: string; annual: string; annualCents: number; confirmedCents: number; estimatedCents: number; included: string[]; missing: string[]; cash: boolean }): { headline: string; supportLine: string } {
  const { included, missing } = input;
  const lower = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
  const names = (labels: string[]) => { const all = labels.map(lower); return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]; };
  if (!included.length) return { headline: 'No costs are recorded for this home yet', supportLine: missing.length ? `Add ${missing.length === 1 ? 'one' : 'any'} of these to start your total: ${names(missing)}.`.slice(0, 240) : 'Add a home expense to start your total.' };
  const headline = !missing.length ? `Your home costs about ${input.monthly} per month`
    : included.length === 1 ? `${included[0]} is about ${input.monthly} per month. ${missing.length} other ${missing.length === 1 ? 'cost isn’t' : 'costs aren’t'} recorded yet`
      : `The ${included.length} costs you’ve recorded are about ${input.monthly} per month. ${missing.length} more ${missing.length === 1 ? 'isn’t' : 'aren’t'} recorded yet`;
  const basis = input.confirmedCents === input.annualCents ? ', from confirmed records' : input.estimatedCents === input.annualCents ? ', all estimated' : '';
  const year = `That’s ${input.annual} a year in ${input.cash ? 'cash spending' : 'running costs'}${basis}.`;
  const full = missing.length ? `${year} Not counted: ${names(missing)}.` : year;
  return { headline, supportLine: full.length <= 240 ? full : `${year} ${missing.length} costs are not counted.` };
}

/** The biggest cost, said as the biggest of what is recorded: "100% of costs" with five missing is not a finding about the home. */
export function largestCostLines(included: ReadonlyArray<{ label: string; monthlyAmountCents: number | null }>, missing: readonly string[]): { headline?: string; supportLine?: string } {
  const [top] = included;
  if (top?.monthlyAmountCents == null) return {};
  const amount = `about ${money(top.monthlyAmountCents / 100)} a month`;
  const rest = missing.length ? `${missing.length} other ${missing.length === 1 ? 'cost isn’t' : 'costs aren’t'} recorded yet, so this could change.` : 'Every cost that applies to this home is recorded.';
  return { headline: included.length === 1 ? `${top.label} is the only cost recorded so far, ${amount}` : `${top.label} is the largest of the ${included.length} costs you’ve recorded, ${amount}`, supportLine: rest };
}

const categoryReview: Record<OwnershipCostCategory, { label: string; operationId: AskOperationId; message: string }> = {
  PROPERTY_TAX: { label: 'Review property tax', operationId: 'PROPERTY_TAX_APPEAL_READINESS', message: 'Review my property tax details and appeal readiness' },
  INSURANCE: { label: 'Review insurance', operationId: 'COVERAGE_GAPS', message: 'Review my insurance coverage and premium' },
  HOA: { label: 'Review HOA records', operationId: 'HOA_COMPLIANCE_STATUS', message: 'Review my HOA records and compliance status' },
  UTILITIES: { label: 'Review utilities', operationId: 'SAVINGS_OPPORTUNITIES', message: 'Review my utility costs and savings opportunities' },
  MORTGAGE_PRINCIPAL: { label: 'Review financing', operationId: 'REFINANCE_ANALYSIS', message: 'Review my mortgage financing and refinance outlook' },
  MORTGAGE_INTEREST: { label: 'Review financing', operationId: 'REFINANCE_ANALYSIS', message: 'Review my mortgage financing and refinance outlook' },
  PMI: { label: 'Review financing', operationId: 'REFINANCE_ANALYSIS', message: 'Review my mortgage financing and refinance outlook' },
  RECURRING_HOME_SERVICE: { label: 'Review recurring services', operationId: 'SAVINGS_OPPORTUNITIES', message: 'Review recurring home-service costs and savings opportunities' },
  ROUTINE_MAINTENANCE: { label: 'Review maintenance', operationId: 'MAINTENANCE_STATUS', message: 'Review my home maintenance plan' },
  KNOWN_REPAIR: { label: 'Review capital plan', operationId: 'CAPITAL_RESERVE_PLAN', message: 'Review my capital reserve plan and known repairs' },
  CAPITAL_PROJECT: { label: 'Review capital plan', operationId: 'CAPITAL_RESERVE_PLAN', message: 'Review my capital reserve plan and projects' },
  RESERVE_CONTRIBUTION: { label: 'Review reserve plan', operationId: 'CAPITAL_RESERVE_PLAN', message: 'Review my capital reserve plan' },
};

const moneyFromCents = (cents: number | null | undefined) => cents == null ? 'Unknown' : money(cents / 100);
const codeLabel = (value: string) => value.toLowerCase().replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
const ownershipCommandAction = (id: string, label: string, entityId: string, style: 'PRIMARY' | 'SECONDARY' = 'SECONDARY') => ({
  // The command reads which action was pressed from `actionId`; without it every one of these answered "Choose an action from Ownership Costs".
  id, actionId: id, label, interactionType: 'MUTATE_RECORD' as const, message: OWNERSHIP_COST_COMMAND_MESSAGE,
  operationId: 'OWNERSHIP_COST_COMMAND', style,
  // A home-level command has no target entity. Persisting an empty identifier
  // violates the action contract and makes the entire saved answer unreadable.
  ...(entityId ? { entityId, entityType: 'OWNERSHIP_COST_ACTION' } : {}),
});

/** The label of the Add action a category's correction offers, in the words Desktop's expense page uses. */
const EXPENSE_ADD_LABELS: Record<string, string> = { UTILITIES: 'Add a utility expense', PROPERTY_TAX: 'Add a property tax payment', KNOWN_REPAIR: 'Add a repair expense' };
/** The costs read from repeating tasks: the form opens as one, and its cost is what the total then counts. */
const UPKEEP_ADDS: Record<string, { id: string; label: string; message: string }> = {
  RECURRING_HOME_SERVICE: { id: 'ownership-cost-add-service', label: 'Add a home service', message: 'Add a home service I pay for' },
  ROUTINE_MAINTENANCE: { id: 'ownership-cost-add-upkeep', label: 'Add a routine cost', message: 'Add routine maintenance I pay for' },
};
const hoaMissingActions = (propertyId: string, hasHoa: boolean) => (hasHoa ? ['ASSOCIATION'] as const : ['ASSOCIATION', 'NONE'] as const).map((kind) => ({
  id: HOA_COMMAND_ACTION_IDS[kind], label: kind === 'NONE' ? 'I don’t have an HOA' : 'Add HOA dues', interactionType: 'MUTATE_RECORD' as const, message: HOA_COMMAND_MESSAGES[kind],
  operationId: 'HOA_COMPLIANCE_COMMAND' as const, entityType: HOA_PROPERTY_ENTITY_TYPE, entityId: propertyId, style: kind === 'NONE' ? 'SECONDARY' as const : 'PRIMARY' as const,
}));
/** Asking for the expenses themselves, or to record one, rather than for the cost totals. */
const expenseFocusPattern = /\b(?:my|our|recent|recorded)\s+expenses\b|\bexpenses?\s+(?:list|log|history|tracker)\b|\b(?:add|record|log|enter)\s+(?:an?|my|another)\s+(?:new\s+)?expense\b/i;

interface OwnExpenseRow {
  id: string; description: string; category: ExpenseCategory; amount: unknown; transactionDate: Date; projectId: string | null;
  merchant?: string | null; notes?: string | null; room?: { name: string } | null; inventoryItem?: { name: string } | null; receipts?: Array<{ id: string; title: string }>;
}
/** The expenses the caller recorded for this home (Desktop's page is the same: an expense belongs to the profile that recorded it), newest first. */
async function ownExpenses(userId: string, propertyId: string): Promise<{ rows: OwnExpenseRow[]; total: number }> {
  const db = prisma as any;
  const profile = await db.homeownerProfile.findFirst({ where: { userId }, select: { id: true } });
  if (!profile) return { rows: [], total: 0 };
  const where = { propertyId, homeownerProfileId: profile.id };
  const [rows, total] = await Promise.all([
    db.expense.findMany({ where, orderBy: [{ transactionDate: 'desc' }, { id: 'asc' }], take: 10, select: { id: true, description: true, category: true, amount: true, transactionDate: true, projectId: true, merchant: true, notes: true, room: { select: { name: true } }, inventoryItem: { select: { name: true } } } }),
    db.expense.count({ where }),
  ]);
  // Receipts are extra: the list is still right when they cannot be read.
  const receipts = await linkedRecordsByEntity({ propertyId, entityType: 'EXPENSE', entityIds: rows.map((row: OwnExpenseRow) => row.id) }).catch(() => new Map<string, LinkedRecordRef[]>());
  return { rows: rows.map((row: OwnExpenseRow) => ({ ...row, receipts: (receipts.get(row.id) ?? []).filter((link) => link.purpose === 'RECEIPT').map((link) => ({ id: link.recordId, title: link.title })) })), total };
}

/** The "Expenses you recorded" list (FRD v1.467): the source of five cost categories, with Add on the header and Change and Delete on each row. */
export function ownershipExpensesBlock(expenses: { rows: readonly OwnExpenseRow[]; total: number }, canChange: boolean): AskPresentationBlock | null {
  if (!expenses.rows.length && !canChange) return null;
  const action = (id: string, label: string, entityId: string) => ({ ...ownershipCommandAction(id, label, entityId), style: 'QUIET' as const });
  const items = expenses.rows.map((row) => ({
    id: row.id, entityType: 'EXPENSE', title: row.description, description: row.notes ? row.notes.slice(0, 200) : null,
    meta: [EXPENSE_CATEGORY_LABELS[row.category] ?? codeLabel(String(row.category)), `$${Number(row.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, row.transactionDate.toISOString().slice(0, 10), row.merchant ? `Paid to ${row.merchant}` : null, row.inventoryItem?.name ?? null, row.room?.name ?? null, row.receipts?.length ? 'Receipt attached' : null, row.projectId ? 'From a project' : null].filter((value): value is string => Boolean(value)),
    status: null, href: null,
    // An expense a project created is changed with the project, so it carries no action here.
    actions: canChange && !row.projectId ? [action(EXPENSE_ACTION_IDS.EDIT, 'Change', row.id), action(EXPENSE_ACTION_IDS.DELETE, 'Delete', row.id)] : [],
  }));
  // Each receipt once, under the newest expense it belongs to; opening one works as it does in Home Records.
  const receipts = [...new Map(expenses.rows.flatMap((row) => (row.receipts ?? []).map((receipt) => [receipt.id, { ...receipt, expense: row.description }] as const)).reverse()).values()].reverse();
  return {
    type: 'GROUPED_LIST', id: 'ownership-cost-expenses', title: 'Expenses you recorded',
    description: expenses.rows.length
      ? `${expenses.total > expenses.rows.length ? `The newest ${expenses.rows.length} of ${expenses.total}. ` : ''}Utilities, internet, HOA, property tax and home services count in your running costs; repairs and improvements count in cash outflow. Insurance comes from your policy instead. Expenses other household members recorded count too but are not listed here.`
      : 'None recorded yet. A bill, repair or tax payment you add here also counts in your ownership costs.',
    filters: [], sections: [{ id: 'recorded-expenses', title: 'Expenses', count: expenses.total, items },
      ...(receipts.length ? [{ id: 'expense-receipts', title: 'Receipts', count: receipts.length, items: receipts.map((receipt) => ({ id: receipt.id, entityType: 'PROPERTY_RECORD', title: receipt.title, description: null, meta: [`For ${receipt.expense}`.slice(0, 120)], status: null, href: null, actions: [] })) }] : [])],
    // A list's own action is a workflow start; the row actions below are record changes.
    actions: canChange ? [{ ...ownershipCommandAction(EXPENSE_ACTION_IDS.ADD, 'Add an expense', '', 'PRIMARY'), interactionType: 'START_WORKFLOW' as const }] : [],
  };
}


async function ownershipChangesResult(userId: string, propertyId: string, lens: OwnershipCostCurrentLens): Promise<AskOperationResult> {
  // Match the traditional workspace's load path: refresh the canonical current
  // snapshot before comparing observed periods. The read-model refresh owns
  // fingerprinting/deduplication, so asking twice does not manufacture history.
  await ownershipCostReadModelService.getCurrent(propertyId, userId, lens, { refresh: true }).catch(() => null);
  const [changes, decisions, access] = await Promise.all([
    ownershipCostChangeService.refreshObservedChanges(propertyId, userId, lens),
    ownershipCostDecisionService.list(propertyId, userId),
    ensurePropertyAccess(userId, propertyId),
  ]);
  const canChange = access.role !== HouseholdRole.VIEWER;
  const currentByAction = new Map(decisions.decisions.map((decision) => [decision.sourceActionId, decision]));
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'ownership-cost-changes-summary',
    title: changes.comparable ? `${changes.changes.length} ownership-cost change${changes.changes.length === 1 ? '' : 's'} found` : 'More history is needed to compare ownership costs',
    body: changes.comparable ? `Recurring costs changed by ${moneyFromCents(changes.totalRecurringDeltaCents)} and one-time costs changed by ${moneyFromCents(changes.totalOneTimeDeltaCents)} across the compared periods.` : changes.reason ?? 'There are not yet two comparable observed periods.',
    tone: changes.changes.some((change) => change.materiality.material) ? 'CAUTION' : 'DEFAULT',
    actions: changes.comparable ? [] : [{
      id: 'ownership-cost-refresh-and-compare', label: 'Refresh and compare',
      interactionType: 'START_WORKFLOW',
      message: `Refresh my ${lens === 'CASH_OUTFLOW' ? 'cash outflow' : 'operating expense'} ownership cost sources and show what changed`,
      operationId: 'OWNERSHIP_COSTS', style: 'PRIMARY',
    }],
  }];
  if (changes.changes.length) blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-changes', title: 'What changed', filters: [],
    description: 'Ranked observed changes; estimates and unsupported explanations remain visibly labeled.',
    sections: [{ id: 'observed-changes', title: 'Compared periods', count: changes.changes.length, items: changes.changes.map((change, index) => {
      const sourceActionId = `ownership-cost-change:${change.id}`;
      const decision = currentByAction.get(sourceActionId);
      return {
        id: change.id ?? `${change.category}-${index}`, entityType: 'OWNERSHIP_COST_CHANGE', title: change.label,
        description: `${change.explanation} Prior: ${moneyFromCents(change.priorAnnualCents)}. Current: ${moneyFromCents(change.currentAnnualCents)}. Change: ${change.deltaCents >= 0 ? '+' : ''}${moneyFromCents(change.deltaCents)}.`,
        status: decision?.lifecycleState ?? (change.materiality.material ? 'MATERIAL' : 'OBSERVED'),
        meta: [change.impact.toLowerCase(), change.confidence.toLowerCase() + ' confidence', change.explanationStatus.toLowerCase()],
        actions: canChange ? [
          ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_ACCEPT, decision?.destination?.label ?? 'Take action', change.id ?? '', 'PRIMARY'),
          ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_SAVE, 'Save', change.id ?? ''),
          ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_SNOOZE, 'Snooze', change.id ?? ''),
          ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_NO_ACTION, 'No action', change.id ?? ''),
          ...(decision ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_RESOLVE, 'Resolve', change.id ?? ''), ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_DISMISS, 'Dismiss', change.id ?? '')] : []),
          ...(decision && ['RESOLVED', 'DISMISSED', 'NO_ACTION'].includes(decision.lifecycleState) ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CHANGE_REOPEN, 'Reopen', change.id ?? '')] : []),
          { ...viewAction('current', categoryReview[change.category].label), operationId: categoryReview[change.category].operationId, message: categoryReview[change.category].message, id: `ownership-cost-review-${change.category.toLowerCase()}` },
        ] : [{ ...viewAction('current', categoryReview[change.category].label), operationId: categoryReview[change.category].operationId, message: categoryReview[change.category].message, id: `ownership-cost-review-${change.category.toLowerCase()}` }],
      };
    }) }], actions: [],
  });
  blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-notifications', title: 'Reminders and revisit events', description: decisions.lifecycleRule, filters: [],
    sections: [{ id: 'ownership-cost-notification-preferences', title: 'Reminder preferences', count: 4, items: (Object.entries(decisions.notificationPreferences) as Array<[keyof typeof decisions.notificationPreferences, boolean]>).map(([type, enabled]) => ({
      id: type, entityType: 'OWNERSHIP_COST_NOTIFICATION', title: codeLabel(type), description: enabled ? 'Enabled' : 'Disabled', status: enabled ? 'ON' : 'OFF', meta: [],
      actions: canChange ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.TOGGLE_NOTIFICATION, enabled ? 'Turn off' : 'Turn on', `${type}:${String(!enabled)}`)] : undefined,
    })) }], actions: [],
  });
  if (decisions.revisitEvents.length) blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-revisits', title: 'Scheduled revisits',
    description: 'Snoozed ownership-cost decisions that will return to your attention.', filters: [],
    sections: [{ id: 'ownership-cost-revisit-events', title: 'Upcoming', count: decisions.revisitEvents.length, items: decisions.revisitEvents.map((event) => ({
      id: event.decisionId, entityType: 'OWNERSHIP_COST_DECISION', title: codeLabel(event.category),
      description: event.reason, status: 'SCHEDULED',
      meta: [`Revisit ${event.revisitAt.slice(0, 10)}`], actions: [],
    })) }], actions: [],
  });
  blocks.push(ownershipViewSwitcher('changes'));
  blocks.push({ type: 'BOUNDARY', id: 'ownership-cost-change-boundary', title: 'Observed comparison', body: changes.limitations.join(' ') || 'Changes compare recorded periods with stable category definitions; unexplained changes are not presented as facts.', severity: 'INFO', suggestions: [] });
  return withOwnershipCollections({ status: changes.comparable ? 'ANSWERED' : 'READY_WITH_LIMITATIONS', reasonCode: changes.comparable ? undefined : 'OWNERSHIP_COST_HISTORY_LIMITED', blocks, suggestions: [] });
}

/** The forecast offers 1, 3, 5 and 10 years. A named horizon ("3-year", "in 2 years", "by 2031") takes the shortest offered horizon that covers it; none named or beyond 10 years keeps 5. */
export function ownershipForecastHorizonYears(message: string, now: Date = new Date()): number {
  const offered = [1, 3, 5, 10];
  const literal = Number(message.match(/\b(1|3|5|10)[ -]year\b/i)?.[1]);
  if (offered.includes(literal)) return literal;
  const target = parseTargetDate(message, now);
  if (!target) return 5;
  return offered.find((years) => years * 12 >= target.months) ?? 5;
}

async function ownershipForecastResult(userId: string, propertyId: string, lens: OwnershipCostCurrentLens, message: string): Promise<AskOperationResult> {
  const horizonYears = ownershipForecastHorizonYears(message);
  const [forecast, scenarios, access] = await Promise.all([
    ownershipCostForecastService.getForecast(propertyId, userId, lens, horizonYears),
    ownershipCostForecastService.listScenarios(propertyId, userId),
    ensurePropertyAccess(userId, propertyId),
  ]);
  const canChange = access.role !== HouseholdRole.VIEWER;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'ownership-cost-forecast-summary', title: `The ${horizonYears}-year base case reaches ${moneyFromCents(forecast.summary.endYear.baseCents)}`,
    body: `The planning range is ${moneyFromCents(forecast.summary.endYear.lowCents)} to ${moneyFromCents(forecast.summary.endYear.highCents)}. It begins after the latest recorded period and is shown in nominal dollars.`,
    tone: forecast.stale.isStale ? 'CAUTION' : 'DEFAULT', actions: [],
  }, {
    type: 'TABLE', id: 'ownership-cost-forecast-periods', title: 'Annual planning range', description: 'Low, base and high forward scenarios.', preferredPresentation: 'TABLE',
    columns: [{ key: 'year', label: 'Year' }, { key: 'low', label: 'Low' }, { key: 'base', label: 'Base' }, { key: 'high', label: 'High' }],
    rows: forecast.periods.map((period) => ({ id: String(period.year), values: { year: String(period.year), low: moneyFromCents(period.lowCents), base: moneyFromCents(period.baseCents), high: moneyFromCents(period.highCents) } })), totalCount: forecast.periods.length, actions: [],
  }, {
    type: 'GROUPED_LIST', id: 'ownership-cost-forecast-drivers', title: 'What drives the range', description: 'Ranked by sensitivity at the selected horizon.', filters: [],
    sections: [{ id: 'forecast-drivers', title: 'Drivers', count: forecast.drivers.length, items: forecast.drivers.map((driver) => ({ id: driver.category, entityType: 'OWNERSHIP_COST_CATEGORY', title: driver.label, description: `${driver.rateSourceLabel} Annual rate: ${(driver.lowRate * 100).toFixed(1)}% / ${(driver.baseRate * 100).toFixed(1)}% / ${(driver.highRate * 100).toFixed(1)}%. Horizon sensitivity: ${moneyFromCents(driver.sensitivityCents)}.`, status: driver.rateSource.replace(/_/g, ' '), meta: driver.knownEvents.slice(0, 3).map((event) => `${event.year}: ${event.label}`) })) }], actions: [],
  }];
  if (canChange) blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-forecast-actions', title: 'Forecast actions', description: 'Save the current range or save a what-if with one cost changed.', filters: [],
    sections: [{ id: 'forecast-actions', title: 'Next steps', count: 2, items: [
      { id: 'save-forecast', entityType: 'OWNERSHIP_COST_FORECAST', title: forecast.forecastId ? 'Recalculate the saved forecast' : 'Save this forecast', description: `${horizonYears}-year ${lens === 'CASH_OUTFLOW' ? 'cash outflow' : 'operating expense'} range.`, meta: [], actions: [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.SAVE_FORECAST, forecast.forecastId ? 'Recalculate' : 'Save forecast', `${lens}:${horizonYears}`, 'PRIMARY')] },
      { id: 'create-scenario', entityType: 'OWNERSHIP_COST_SCENARIO', title: 'Save a planning scenario', description: 'See what happens if one kind of cost grows faster, or changes by a set amount each year.', meta: [], actions: [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CREATE_SCENARIO, 'Save a scenario', `${lens}:${horizonYears}`, 'PRIMARY')] },
    ] }], actions: [],
  });
  if (scenarios.length) blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-scenarios', title: 'Saved scenarios', description: 'Each keeps the figures it was made with. Out-of-date ones are labeled.', filters: [],
    sections: [{ id: 'saved-scenarios', title: 'Compare', count: scenarios.length, items: scenarios.map((scenario) => ({ id: scenario.id, entityType: 'OWNERSHIP_COST_SCENARIO', title: scenario.name, description: `${scenario.forecast.horizonYears}-year base ${moneyFromCents(scenario.forecast.summary.endYear.baseCents)}; range ${moneyFromCents(scenario.forecast.summary.endYear.lowCents)} – ${moneyFromCents(scenario.forecast.summary.endYear.highCents)}.${scenario.staleReason ? ` ${scenario.staleReason}` : ''}`, status: scenario.isStale ? 'STALE' : scenario.status, meta: [], actions: canChange ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.RENAME_SCENARIO, 'Rename', scenario.id), ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.ARCHIVE_SCENARIO, 'Archive', scenario.id), ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.DELETE_SCENARIO, 'Delete', scenario.id)] : undefined })) }], actions: [],
  });
  blocks.push(ownershipViewSwitcher('forecast'));
  blocks.push({ type: 'BOUNDARY', id: 'ownership-cost-forecast-boundary', title: 'Planning range, not a prediction', body: forecast.disclaimer || forecast.limitations.join(' '), severity: 'INFO', suggestions: [] });
  return withOwnershipCollections({ status: forecast.stale.isStale ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: forecast.stale.isStale ? 'OWNERSHIP_COST_FORECAST_STALE' : undefined, blocks, suggestions: [] });
}

async function ownershipBufferResult(userId: string, propertyId: string, lens: OwnershipCostCurrentLens): Promise<AskOperationResult> {
  const [variability, access] = await Promise.all([ownershipCostVariabilityService.getVariability(propertyId, userId, lens), ensurePropertyAccess(userId, propertyId)]);
  const canChange = access.role !== HouseholdRole.VIEWER;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'ownership-cost-buffer-summary', title: `A monthly planning buffer of ${moneyFromCents(variability.planningBuffer.monthlyCashBufferCents)}`,
    body: `The separately tracked capital reserve is ${moneyFromCents(variability.planningBuffer.capitalReserveCents)}. ${variability.eligibility.reason}`,
    tone: variability.eligibility.eligible ? 'DEFAULT' : 'CAUTION', actions: [],
  }];
  if (variability.measured.periods.length) blocks.push({
    type: 'TABLE', id: 'ownership-cost-observed-variability', title: 'Observed annual periods', description: 'Recurring and one-time capital amounts remain separate.', preferredPresentation: 'TABLE',
    columns: [{ key: 'year', label: 'Year' }, { key: 'recurring', label: 'Recurring' }, { key: 'capital', label: 'One-time capital' }],
    rows: variability.measured.periods.map((period) => ({ id: period.snapshotId, values: { year: String(period.year), recurring: moneyFromCents(period.recurringCents), capital: moneyFromCents(period.oneTimeCents) } })), totalCount: variability.measured.periods.length, actions: [],
  });
  blocks.push({
    type: 'GROUPED_LIST', id: 'ownership-cost-buffer-options', title: 'Planning options', description: 'Continue in Ask with the owner of each planning decision.', filters: [],
    sections: [{ id: 'buffer-options', title: 'Next steps', count: 2, items: [
      { id: 'monthly-buffer', entityType: 'OWNERSHIP_COST_BUFFER', title: 'Monthly cash buffer', description: `${moneyFromCents(variability.planningBuffer.monthlyCashBufferCents)} based on the forward scenario range.`, meta: [], actions: canChange && variability.planningBuffer.monthlyHandoff.enabled ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.MONTHLY_BUFFER, 'Use this monthly buffer', `${lens}:MONTHLY_CASH_BUFFER`, 'PRIMARY')] : undefined },
      { id: 'capital-reserve', entityType: 'OWNERSHIP_COST_BUFFER', title: 'Capital reserve', description: `${moneyFromCents(variability.planningBuffer.capitalReserveCents)} for supported upcoming capital needs.`, meta: [], actions: canChange && variability.planningBuffer.capitalHandoff.enabled ? [ownershipCommandAction(OWNERSHIP_COST_ACTION_IDS.CAPITAL_RESERVE, 'Use this capital reserve', `${lens}:CAPITAL_RESERVE`, 'PRIMARY')] : undefined },
    ] }], actions: [],
  });
  blocks.push(ownershipViewSwitcher('variability'));
  blocks.push({ type: 'BOUNDARY', id: 'ownership-cost-buffer-boundary', title: 'Scenario-based planning support', body: `${variability.planningBuffer.nonDuplicationRule} ${variability.limitations.join(' ')}`, severity: 'INFO', suggestions: [] });
  return withOwnershipCollections({ status: variability.eligibility.eligible ? 'ANSWERED' : 'READY_WITH_LIMITATIONS', reasonCode: variability.eligibility.eligible ? undefined : 'OWNERSHIP_COST_VARIABILITY_LIMITED', blocks, suggestions: [] });
}

/** Well inside the Ask execution timeout (15 s default), leaving time for the rest of the answer. */
const OWNERSHIP_COST_REFRESH_BUDGET_MS = 6_000;

/**
 * Browser run 2026-12-28 (CD-09): "What if electricity prices increase by 15%?" got "Nothing in your home record answers this". A utility price change is
 * applied to the home's recorded utilities category, with every assumption stated; with no utilities recorded the answer says so instead of guessing.
 */
export const UTILITY_PRICE_WHAT_IF = /\b(?:what if|what happens if|if|suppose|assuming)\b.{0,40}\b(electric(?:ity|al)?|power|utility|utilities|energy|natural gas|gas|water)\b.{0,30}\b(?:prices?|rates?|bills?|costs?)\b.{0,30}\b(?:increase[sd]?|rise[sn]?|rose|go(?:es)? up|went up|jump(?:s|ed)?|climb(?:s|ed)?|double[sd]?)\b/i;

export function utilityPriceChange(message: string): { percent: number; fuel: string } | null {
  const match = UTILITY_PRICE_WHAT_IF.exec(message);
  if (!match) return null;
  const percent = /\bdouble[sd]?\b/i.test(message) ? 100 : Number(message.match(/(\d+(?:\.\d+)?)\s*(?:%|percent)/i)?.[1]);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 500) return null;
  const word = match[1].toLowerCase();
  const fuel = /^electric|^power$/.test(word) ? 'electricity' : /gas/.test(word) ? 'gas' : word === 'water' ? 'water' : 'utility';
  return { percent, fuel };
}

export function utilityPriceWhatIfAnswer(change: { percent: number; fuel: string }, utilities: { label: string; amountCents: number | null; amountKind: string } | null): AskOperationResult {
  const priceWord = change.fuel === 'utility' ? 'utility prices' : `${change.fuel} prices`;
  if (!utilities || utilities.amountCents == null || utilities.amountKind === 'MISSING') {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'UTILITY_PRICE_WHAT_IF_NO_UTILITIES',
      blocks: [{
        type: 'SUMMARY', id: 'utility-price-what-if',
        title: `No utility costs are recorded, so I can’t size a ${change.percent}% rise`,
        body: `This home’s ownership costs have no utilities amount, and I won’t guess one. Add your utility bills as expenses and I can show what a ${change.percent}% rise in ${priceWord} would add.`,
        tone: 'CAUTION', actions: [],
      }],
      suggestions: ['Add an expense', 'Show my ownership costs'],
    };
  }
  const annualIncrease = Math.round(utilities.amountCents * change.percent / 100);
  const estimated = utilities.amountKind === 'ESTIMATED';
  return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: 'UTILITY_PRICE_WHAT_IF',
    blocks: [{
      type: 'SUMMARY', id: 'utility-price-what-if',
      title: `A ${change.percent}% rise in ${priceWord} would add about ${money(annualIncrease / 100)} a year`,
      body: `That is about ${money(annualIncrease / 1200)} a month on top of the ${money(utilities.amountCents / 100)} a year of ${utilities.label.toLowerCase()} in this home’s ownership costs. This is a what-if: nothing was saved or changed.`,
      bullets: [
        { label: 'Starting amount', body: `${money(utilities.amountCents / 100)} a year of ${utilities.label.toLowerCase()}, ${estimated ? 'an estimate (no confirmed bills)' : 'from recorded or confirmed costs'}.` },
        { label: 'Usage', body: 'Assumes you use the same amount; only the price changes.' },
        ...(change.fuel === 'utility' ? [] : [{ label: 'What the rise applies to', body: `The record keeps utilities as one amount, not split by ${change.fuel}, so the whole amount is raised. If ${change.fuel} is only part of your bills, the real increase is smaller.` }]),
      ],
      tone: 'DEFAULT', actions: [],
    }],
    suggestions: ['Show my ownership costs', 'How can I lower my utility bills?'],
  };
}

/**
 * Browser run 2026-12-28 (FU-05.2): "What assumptions did you use?" after the ownership costs (restated by the follow-up context as "... for the ownership
 * costs") repeated the cost card. It now lists each included category with where its amount comes from: confirmed records, an estimate, or missing.
 */
export const OWNERSHIP_ASSUMPTIONS_QUESTION = /\b(?:what|which)\s+(?:assumptions|inputs|numbers|figures)\b|\bhow (?:did you|was (?:this|that|it)) (?:calculate|estimate|work out|figure)\w*\b/i;

export function ownershipAssumptionsAnswer(
  categories: ReadonlyArray<{ category: string; label: string; amountCents: number | null; amountKind: string }>, annualTotalCents: number,
): AskOperationResult {
  const kindLabel: Record<string, string> = { CONFIRMED: 'From your records', ESTIMATED: 'Estimated', MISSING: 'Missing — not counted', NOT_APPLICABLE: 'Not applicable' };
  const groups = (['CONFIRMED', 'ESTIMATED', 'MISSING'] as const).map((kind) => ({ kind, rows: categories.filter((category) => category.amountKind === kind) })).filter((group) => group.rows.length);
  const estimatedCount = categories.filter((category) => category.amountKind === 'ESTIMATED').length;
  const missingCount = categories.filter((category) => category.amountKind === 'MISSING').length;
  return {
    status: 'ANSWERED', reasonCode: 'OWNERSHIP_COST_ASSUMPTIONS',
    blocks: [{
      type: 'SUMMARY', id: 'ownership-costs-assumptions',
      title: 'What the ownership-cost total is based on',
      body: `The ${money(annualTotalCents / 100)} a year adds up ${categories.length} categor${categories.length === 1 ? 'y' : 'ies'}. ${estimatedCount ? `${estimatedCount} ${estimatedCount === 1 ? 'is an estimate' : 'are estimates'}, not your own bills. ` : ''}${missingCount ? `${missingCount} ${missingCount === 1 ? 'has' : 'have'} no amount and ${missingCount === 1 ? 'is' : 'are'} not counted as zero. ` : ''}Each category and its source is listed below.`,
      tone: estimatedCount || missingCount ? 'CAUTION' : 'DEFAULT', actions: [],
    }, {
      type: 'GROUPED_LIST', filters: [], id: 'ownership-costs-assumption-list', title: 'Categories and their sources',
      sections: groups.map((group) => ({
        id: `assumptions-${group.kind.toLowerCase()}`, title: kindLabel[group.kind], count: group.rows.length,
        items: group.rows.map((row) => ({ id: `assumption-${row.category.toLowerCase()}`, title: row.label, description: null, meta: [row.amountCents == null ? 'No amount' : `${money(row.amountCents / 100)} a year`], status: null, href: null, actions: [] })),
      })),
      actions: [],
    }] as AskPresentationBlock[],
    suggestions: [],
  };
}

const REPEATS: Record<string, string> = { DAILY: 'every day', WEEKLY: 'every week', MONTHLY: 'every month', QUARTERLY: 'every 3 months', SEMI_ANNUALLY: 'every 6 months', ANNUALLY: 'every year' };
/** The wider list each cost's records come from. */
const WIDER_RECORDS: Partial<Record<OwnershipCostCategory, { label: string; message: string; operationId: AskOperationId }>> = {
  UTILITIES: { label: 'See all my expenses', message: 'Show my expenses', operationId: 'OWNERSHIP_COSTS' },
  KNOWN_REPAIR: { label: 'See all my expenses', message: 'Show my expenses', operationId: 'OWNERSHIP_COSTS' },
  ROUTINE_MAINTENANCE: { label: 'See all open tasks', message: 'Show all open maintenance tasks', operationId: 'MAINTENANCE_STATUS' },
  RECURRING_HOME_SERVICE: { label: 'See all open tasks', message: 'Show all open maintenance tasks', operationId: 'MAINTENANCE_STATUS' },
  PROPERTY_TAX: { label: 'See property tax documents', message: 'Show my property tax documents', operationId: 'DOCUMENT_LOOKUP' },
  HOA: { label: 'See HOA records', message: 'Show my HOA records', operationId: 'HOA_COMPLIANCE_STATUS' },
};
const COST_RECORDS_SHOWN = 50;

/** The records one cost is added up from (FRD v1.692), so they come to the same total. */
async function ownershipCostRecordsResult(userId: string, propertyId: string, category: OwnershipCostCategory, lens: OwnershipCostCurrentLens): Promise<AskOperationResult> {
  const name = costRecordsName(category);
  let costs: Awaited<ReturnType<typeof ownershipCostReadModelService.getCurrent>>;
  let contributions: Awaited<ReturnType<typeof ownershipCostReadModelService.getContributions>>;
  try {
    costs = await ownershipCostReadModelService.getCurrent(propertyId, userId, lens, { refresh: true, refreshBudgetMs: OWNERSHIP_COST_REFRESH_BUDGET_MS });
    contributions = await ownershipCostReadModelService.getContributions(propertyId, userId, costs.snapshot.id, category);
  } catch {
    return { status: 'UNAVAILABLE', reasonCode: 'OWNERSHIP_COST_SNAPSHOT_UNAVAILABLE', suggestions: [], blocks: [{
      type: 'SUMMARY', id: 'ownership-costs-unavailable', title: `The records behind your ${name} cost can’t be read right now`, body: 'Nothing was changed. Try again in a moment.', tone: 'CAUTION', actions: [],
    }] };
  }
  const ids = (entityType: string) => contributions.filter((row) => row.entityType === entityType).map((row) => row.entityId);
  const db = prisma as any;
  const many = (model: string, entityType: string, select: Record<string, true>): Promise<any[]> => (ids(entityType).length ? db[model].findMany({ where: { propertyId, id: { in: ids(entityType) } }, select }) : Promise.resolve([]));
  const [access, profile, expenses, tasks, bills, hoa] = await Promise.all([
    ensurePropertyAccess(userId, propertyId),
    db.homeownerProfile.findFirst({ where: { userId }, select: { id: true } }),
    many('expense', 'Expense', { id: true, homeownerProfileId: true, description: true, category: true, amount: true, transactionDate: true, projectId: true, merchant: true }),
    many('propertyMaintenanceTask', 'PropertyMaintenanceTask', { id: true, title: true, isRecurring: true, frequency: true, actualCost: true, estimatedCost: true, lastCompletedDate: true, nextDueDate: true }),
    many('propertyTaxBillRecord', 'PropertyTaxBillRecord', { id: true, taxYear: true }),
    many('hoaAssociation', 'HoaAssociation', { id: true, name: true }),
  ]);
  const canChange = access.role !== HouseholdRole.VIEWER;
  const { rows, others, gone } = costRecordRows(contributions, {
    expenses: expenses.map((row) => ({ id: row.id, description: row.description, label: EXPENSE_CATEGORY_LABELS[row.category as ExpenseCategory] ?? codeLabel(String(row.category)), amount: Number(row.amount), date: row.transactionDate.toISOString().slice(0, 10), merchant: row.merchant ?? null, own: !!profile && row.homeownerProfileId === profile.id, fromProject: Boolean(row.projectId) })),
    tasks: tasks.map((row) => {
      const cost = row.actualCost ?? row.estimatedCost;
      const date: Date | null = row.lastCompletedDate ?? row.nextDueDate;
      return { id: row.id, title: row.title, cost: cost == null ? null : Number(cost), estimated: row.actualCost == null, repeats: row.isRecurring ? REPEATS[row.frequency] ?? 'each time' : null, date: date ? date.toISOString().slice(0, 10) : null };
    }),
    bills, hoa: hoa[0] ?? null,
  });
  const totalCents = contributions.reduce((sum, row) => sum + row.annualCents, 0);
  const wider = WIDER_RECORDS[category]!;
  const count = contributions.length;
  const notes = [
    others.count ? `${others.count} ${others.count === 1 ? 'expense' : 'expenses'} recorded by others in your household ${others.count === 1 ? 'adds' : 'add'} ${money(others.annualCents / 100)}, without the details.` : '',
    gone.count ? `${money(gone.annualCents / 100)} comes from records that are no longer here; it leaves the total when it is next worked out.` : '',
    costs.snapshot.lastKnownGood ? 'This is the last saved total; newer changes may not be in it yet.' : '',
  ].filter(Boolean);
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'ownership-cost-records-summary',
    title: count ? `What makes up your ${name} cost` : `No amounts are recorded for your ${name} cost`,
    body: count
      ? `${count} ${count === 1 ? 'record adds' : 'records add'} up to ${money(totalCents / 100)} a year, about ${money(totalCents / 1200)} a month.${expenses.length ? ' An expense counts once, in the year it was paid.' : ''}${notes.length ? ` ${notes.join(' ')}` : ''}`
      : 'So nothing is counted for it this year. Payments from earlier years are not in this year’s total.',
    tone: 'DEFAULT',
    actions: [{ id: 'ownership-cost-records-wider', label: wider.label, interactionType: 'START_WORKFLOW', message: wider.message, operationId: wider.operationId, style: 'SECONDARY' }],
  }];
  if (rows.length) {
    const rowAction = (id: string, label: string, entityId: string) => ({ ...ownershipCommandAction(id, label, entityId), style: 'QUIET' as const });
    blocks.push({
      type: 'GROUPED_LIST', id: 'ownership-cost-records', title: 'Records in this total',
      description: rows.length > COST_RECORDS_SHOWN ? `The largest ${COST_RECORDS_SHOWN} of ${rows.length}.` : 'The largest first.',
      filters: [], sections: [{ id: 'cost-records', title: 'Records', count: rows.length, items: rows.slice(0, COST_RECORDS_SHOWN).map((row) => ({
        id: row.id, entityType: row.entityType, title: row.title, description: null, meta: row.meta, status: null, href: null,
        actions: canChange && row.ownExpense ? [rowAction(EXPENSE_ACTION_IDS.EDIT, 'Change', row.id), rowAction(EXPENSE_ACTION_IDS.DELETE, 'Delete', row.id)] : [],
      })) }], actions: [],
    });
  }
  const limited = Boolean(gone.count) || costs.snapshot.lastKnownGood;
  return withOwnershipCollections({ status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: limited ? 'OWNERSHIP_COST_COVERAGE_LIMITED' : undefined, blocks, suggestions: [] });
}

async function ownershipCostsResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const lens = ownershipCostLens(message);
  const recordsOf = costRecordsCategory(message);
  if (recordsOf) return ownershipCostRecordsResult(userId, propertyId, recordsOf, lens);
  const assumptionsFocus = OWNERSHIP_ASSUMPTIONS_QUESTION.test(message);
  // A price what-if or an assumptions question is about the current costs; "increase" must not open the what-changed view.
  const view = assumptionsFocus || utilityPriceChange(message) ? 'current' : ownershipView(message);
  if (view === 'changes') return ownershipChangesResult(userId, propertyId, lens);
  if (view === 'forecast') return ownershipForecastResult(userId, propertyId, lens, message);
  if (view === 'variability') return ownershipBufferResult(userId, propertyId, lens);
  const [access, context] = await Promise.all([
    ensurePropertyAccess(userId, propertyId),
    evaluateFeatureContext(propertyId, userId, { featureKey: 'OWNERSHIP_COSTS', operationKey: 'VIEW_ANALYSIS' }),
  ]);
  const activeRequirement = context.requirements[0];
  const canImproveContext = access.role !== HouseholdRole.VIEWER;
  const canChange = canImproveContext;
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
    expectedContextVersion: context.contextVersion,
  }] : [];

  let costs: Awaited<ReturnType<typeof ownershipCostReadModelService.getCurrent>>;
  try {
    costs = await ownershipCostReadModelService.getCurrent(propertyId, userId, lens, { refresh: true, refreshBudgetMs: OWNERSHIP_COST_REFRESH_BUDGET_MS });
    if (/\brefresh\b/i.test(message)) await ownershipCostChangeService.refreshObservedChanges(propertyId, userId, lens);
  } catch {
    return {
      status: captureRequests.length ? 'NEEDS_CONTEXT' : 'UNAVAILABLE',
      reasonCode: captureRequests.length ? 'OWNERSHIP_COST_CONTEXT_REQUIRED' : 'OWNERSHIP_COST_SNAPSHOT_UNAVAILABLE',
      contextVersion: context.contextVersion,
      captureRequests,
      blocks: [{
        type: 'SUMMARY', id: 'ownership-costs-unavailable', title: 'A current ownership-cost total is not ready yet',
        body: 'Cozy could not read your ownership costs just now. Missing amounts are not treated as zero. Add the details below, then ask again.',
        tone: 'CAUTION',
        actions: [],
      }],
      suggestions: [],
    };
  }

  const included = costs.categories
    .filter((category) => category.includedInSelectedLens && category.amountCents != null)
    .sort((left, right) => (right.amountCents ?? 0) - (left.amountCents ?? 0));
  const missing = costs.categories.filter((category) =>
    category.includedInSelectedLens
    && category.applicability !== 'NOT_APPLICABLE'
    && category.amountCents == null);
  if (assumptionsFocus) return ownershipAssumptionsAnswer(costs.categories.filter((category) => category.includedInSelectedLens), costs.snapshot.annualTotalCents);
  const priceChange = utilityPriceChange(message);
  if (priceChange) {
    const utilities = costs.categories.find((category) => category.category === 'UTILITIES') ?? null;
    return utilityPriceWhatIfAnswer(priceChange, utilities);
  }
  const expenses = await ownExpenses(userId, propertyId).catch(() => ({ rows: [] as OwnExpenseRow[], total: 0 }));
  const expenseFocus = expenseFocusPattern.test(message);
  const categoryFocus = /\b(?:largest|biggest|highest|most expensive|which (?:cost |expense )?categor(?:y|ies))\b/i.test(message);
  const largestCategory = included[0];
  const lensLabel = lens === 'CASH_OUTFLOW' ? 'cash spending' : 'running costs';
  const monthly = money(costs.snapshot.monthlyTotalCents / 100);
  const annual = money(costs.snapshot.annualTotalCents / 100);
  const coverageLimited = costs.snapshot.coverageStatus !== 'CREDIBLE'
    || costs.snapshot.lastKnownGood
    || costs.stale.isStale
    || missing.length > 0;
  const permissionLimited = Boolean(activeRequirement && !canImproveContext);

  const expenseBlock = ownershipExpensesBlock(expenses, canChange);
  const ownershipSummary: AskPresentationBlock = {
    type: 'SUMMARY', id: 'ownership-costs-summary',
    title: expenseFocus
      ? `Estimated ownership costs are about ${monthly} per month`
      : categoryFocus && largestCategory?.monthlyAmountCents != null
      ? `${largestCategory.label} is the largest recorded category at about ${money(largestCategory.monthlyAmountCents / 100)} per month`
      : `This home’s recorded ownership costs are about ${monthly} per month`,
    body: `${annual} per year is included in ${lensLabel}.${categoryFocus && largestCategory ? ` ${largestCategory.label} represents ${costs.snapshot.annualTotalCents > 0 ? Math.round(((largestCategory.amountCents ?? 0) / costs.snapshot.annualTotalCents) * 100) : 0}% of that recorded total.` : ''} ${money(costs.evidenceSummary.confirmedAnnualCents / 100)} is supported by confirmed or observed records and ${money(costs.evidenceSummary.estimatedAnnualCents / 100)} is estimated. ${missing.length ? `${missing.length} included categor${missing.length === 1 ? 'y is' : 'ies are'} still missing and not counted as zero.` : 'No included category is currently marked missing.'}`,
    ...(expenseFocus ? {
      headline: `Recurring costs from your home records: about ${monthly} a month`,
      supportLine: `That’s ${annual} a year. These come from your policies, loan and other records, and may include expenses you recorded.`,
    } : categoryFocus ? largestCostLines(included, missing.map((category) => category.label)) : ownershipCostLines({
      monthly, annual, annualCents: costs.snapshot.annualTotalCents, confirmedCents: costs.evidenceSummary.confirmedAnnualCents, estimatedCents: costs.evidenceSummary.estimatedAnnualCents,
      included: included.map((category) => category.label), missing: missing.map((category) => category.label), cash: lens === 'CASH_OUTFLOW',
    })),
    tone: coverageLimited ? 'CAUTION' : 'DEFAULT',
    // This answer already contains the current canonical ownership-cost
    // review. Do not duplicate it with a desktop navigation CTA.
    actions: [],
  };
  const categoriesTable: AskPresentationBlock = {
    type: 'TABLE', id: 'ownership-cost-categories', title: 'Cost by category',
    description: 'Ownership cost categories, ordered by annual amount.',
    preferredPresentation: 'TABLE',
    columns: [{ key: 'category', label: 'Category' }, { key: 'monthly', label: 'Monthly' }, { key: 'annual', label: 'Annual' }, { key: 'evidence', label: 'Evidence' }],
    rows: included.map((category) => ({
      id: category.category,
      values: {
        category: category.label,
        monthly: category.monthlyAmountCents == null ? 'Unknown' : money(category.monthlyAmountCents / 100),
        annual: category.amountCents == null ? 'Unknown' : money(category.amountCents / 100),
        evidence: `${category.amountKind.toLowerCase().replace(/_/g, ' ')}${category.freshnessStatus === 'CURRENT' ? '' : ` · ${category.freshnessStatus.toLowerCase()}`}`,
      },
    })),
    totalCount: included.length,
    actions: [],
  };
  const blocks: AskPresentationBlock[] = expenseFocus ? [{
    type: 'SUMMARY', id: 'ownership-expenses-summary',
    title: expenses.total
      ? `You recorded ${expenses.total} expense${expenses.total === 1 ? '' : 's'} for this home`
      : 'No expenses recorded yet',
    body: expenses.total
      ? 'Review the expenses you recorded below, or add another home expense.'
      : 'Add utility bills, HOA payments, property taxes, repairs, or other home expenses to improve your totals.',
    tone: 'DEFAULT',
    actions: !expenses.total && canChange ? [{ id: 'expense-receipt-scan', label: 'Scan a receipt', interactionType: 'OPEN_FILE_INTAKE' as const, intakeKind: 'RECEIPT' as const, style: 'SECONDARY' as const }] : [],
  }, ...(expenseBlock ? [expenseBlock] : []), ownershipSummary, categoriesTable] : [ownershipSummary, categoriesTable];

  const hasHoa = canChange && missing.some((category) => category.category === 'HOA') ? Boolean(await hoaComplianceService.getAssociation(propertyId).catch(() => null)) : false;
  if (missing.length) {
    blocks.push({
      type: 'GROUPED_LIST', id: 'ownership-cost-missing', title: expenseFocus ? 'Improve this estimate' : 'Information that could improve this total',
      description: 'These may apply to your home, but no amount is recorded, so they are not in the total.',
      filters: [], sections: [{ id: 'missing-cost-categories', title: 'Missing categories', count: missing.length, items: missing.map((category) => {
        const review = categoryReview[category.category];
        return {
          id: category.category, entityType: 'OWNERSHIP_COST_CATEGORY', title: category.label,
          description: category.missingDependencies.length ? category.missingDependencies.join(' · ') : MISSING_COST_HINTS[category.category] ?? 'No usable current amount is recorded.',
          status: 'MISSING', meta: [],
          // Dues repeat, so they are kept with the association; one payment recorded as an expense would count once.
          actions: canChange && category.category === 'HOA' ? hoaMissingActions(propertyId, hasHoa) : canChange && UPKEEP_ADDS[category.category] ? [{
            ...UPKEEP_ADDS[category.category], interactionType: 'MUTATE_RECORD' as const, operationId: 'MAINTENANCE_TASK_CREATE' as const, entityType: 'OWNERSHIP_COST_CATEGORY', entityId: category.category, style: 'PRIMARY' as const,
          }] : [{ id: `ownership-cost-review-${category.category.toLowerCase()}`, label: review.label, interactionType: 'CONVERSATION_CONTINUE', message: review.message, operationId: review.operationId, style: expenseFocus || (canChange && EXPENSE_CATEGORY_FOR_OWNERSHIP_CATEGORY[category.category]) ? 'QUIET' : 'PRIMARY' },
            // The correction for a category an expense feeds (FRD v1.467): record the expense here, in Ask, with that category already chosen.
            ...(canChange && EXPENSE_CATEGORY_FOR_OWNERSHIP_CATEGORY[category.category] ? [ownershipCommandAction(EXPENSE_ACTION_IDS.ADD, EXPENSE_ADD_LABELS[category.category], EXPENSE_CATEGORY_FOR_OWNERSHIP_CATEGORY[category.category]!, 'PRIMARY')] : [])],
        };
      }) }], actions: [],
    });
  }

  const evidence = included.slice(0, 10).map((category) => ({
    label: category.label,
    source: category.sourceDomain
      ? `${category.sourceDomain.toLowerCase().replace(/_/g, ' ')} · ${category.evidenceStatus?.toLowerCase().replace(/_/g, ' ') ?? 'evidence status unknown'}`
      : 'Ownership Cost Intelligence',
    observedAt: category.periodEnd ?? costs.snapshot.calculatedAt,
    claim: {
      targetBlockId: 'ownership-cost-categories',
      targetItemId: category.category,
      text: `${category.label}: ${category.monthlyAmountCents == null ? 'monthly amount unknown' : `${money(category.monthlyAmountCents / 100)} per month`} and ${category.amountCents == null ? 'annual amount unknown' : `${money(category.amountCents / 100)} per year`}.`,
    },
  }));
  if (!expenseFocus && expenseBlock) blocks.push(expenseBlock);
  if (evidence.length) blocks.push({ type: 'EVIDENCE', id: 'ownership-cost-evidence', title: 'Sources and periods', items: evidence });
  blocks.push(ownershipViewSwitcher('current'));
  blocks.push({
    type: 'SUMMARY', id: 'ownership-cost-refresh', title: 'Update from my records',
    body: 'Checks your tax, insurance, loan, utility, HOA, maintenance and project records again.', tone: 'DEFAULT',
    actions: [{ id: 'ownership-cost-refresh-sources', label: 'Update', interactionType: 'START_WORKFLOW', message: `Refresh my ${lens === 'CASH_OUTFLOW' ? 'cash outflow' : 'operating expense'} ownership cost sources`, operationId: 'OWNERSHIP_COSTS', style: 'SECONDARY' }],
  });
  blocks.push({
    type: 'BOUNDARY', id: 'ownership-cost-lens-boundary', title: lens === 'CASH_OUTFLOW' ? 'What cash spending counts' : 'What running costs count',
    body: lens === 'CASH_OUTFLOW'
      ? 'Cash spending includes recorded mortgage principal, repairs, projects, and reserve contributions when available. Principal builds equity and is not a cost in the same way.'
      : 'Running costs leave out mortgage principal, known repairs, big projects and money set aside. Cash spending includes them when they are recorded.',
    severity: 'INFO', suggestions: [],
  });

  return withOwnershipCollections({
    status: captureRequests.length || coverageLimited || permissionLimited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: captureRequests.length
      ? 'OWNERSHIP_COST_CONTEXT_OPTIONAL'
      : permissionLimited
        ? 'OWNERSHIP_COST_CONTEXT_WRITE_PERMISSION_REQUIRED'
        : coverageLimited
          ? 'OWNERSHIP_COST_COVERAGE_LIMITED'
          : undefined,
    contextVersion: context.contextVersion,
    captureRequests,
    blocks,
    suggestions: [],
  });
}

registerCapabilityHandler('savings.opportunities', async (envelope) => savingsOpportunitiesResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('ownership.costs', async (envelope) => ownershipCostsResult(envelope.userId, envelope.propertyId!, envelope.message));
