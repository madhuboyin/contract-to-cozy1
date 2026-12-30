// Item funding goal (audit: ASK_COZY_COMPOUND_CROSS_TOOL_PROMPTS_AUDIT.md): "if I replace my roof in 5 years, how much capital do I need and how much more
// should I be saving?". One read that joins three tools the homeowner would otherwise open one by one: the Home Capital Timeline (what the item costs and
// when the model expects it), the Reserve Fund (what is set aside, what is being deposited) and the financial assumptions (cost growth). All arithmetic is in
// support/itemFunding.ts and every figure in the answer traces to one of those sources; nothing here asks a model for a number.
import { HouseholdRole } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { roofReplacementWhenPattern, type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';
import { getFinancialContextDecisions } from '../../financialContext/context';
import { homeReserveFundService } from '../../homeReserveFund.service';
import { HomeCapitalTimelineService, capitalCategoryDefault } from '../../homeCapitalTimeline.service';
import { PROFILE_ROOF_MESSAGE_PATTERN, profileRoofTimelineItem } from '../support/profileRoof';
import { growthRateOf } from '../support/capitalTimelineCost';
import { itemCostBases, yearsBetween } from '../support/itemCost';
import { humanDate, money } from '../askFormatting';
import { ensurePropertyAccess, isCapitalTimelineAnalysisStale } from '../askHandlerSupport';
import { inventoryAddItemAction } from './inventoryAskActions';
import { chooseFundingItems, fundingItemAmbiguityBody, spokenFundingTerm, namedFundingTerms, selectFundingItems, wantsAllFundingItems } from '../support/itemFundingWording';
import { parseTargetDate } from '../support/targetDate';
import { parseMonthlyBudget } from '../support/moneyAmount';
import {
  DEPOSIT_RATE_WINDOW_MONTHS, buildFundingPlan, depositsPerMonth, pointEstimate,
  type FundingPosture, type FundingTimelineItem,
} from '../support/itemFunding';
import { RESERVE_FUND_ACTION_IDS, RESERVE_FUND_COMMAND_MESSAGE } from '../support/reserveFundConstants';

const homeCapitalTimelineService = new HomeCapitalTimelineService();

export const ITEM_FUNDING_ACTION_IDS = Object.freeze({ CAPITAL_PLAN: 'item-funding-capital-plan' });

const words = (value: unknown) => String(value).toLowerCase().replace(/_/g, ' ');
const dollars = (cents: number) => money(Math.round(cents / 100));
const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`);

function notice(reasonCode: string, id: string, title: string, body: string, actions: any[] = [], status: AskOperationResult['status'] = 'READY_WITH_LIMITATIONS'): AskOperationResult {
  return { status, reasonCode, blocks: [{ type: 'SUMMARY', id, title, body, tone: 'CAUTION', actions } as AskPresentationBlock], suggestions: [] };
}

export async function itemFundingGoalResult(userId: string, propertyId: string, message: string, now: Date = new Date(), itemId: string | null = null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const canManage = access.role !== HouseholdRole.VIEWER;
  const target = parseTargetDate(message, now);

  const [capitalContext, property, inventoryCount, financialContext] = await Promise.all([
    evaluateFeatureContext(propertyId, userId, { featureKey: 'CAPITAL_TIMELINE', operationKey: 'RUN_TIMELINE' }),
    prisma.property.findUnique({ where: { id: propertyId }, select: { homeownerProfileId: true, roofReplacementYear: true } }),
    prisma.inventoryItem.count({ where: { propertyId } }),
    getFinancialContextDecisions(propertyId, userId, 'CAPITAL_TIMELINE'),
  ]);
  const roofNamed = PROFILE_ROOF_MESSAGE_PATTERN.test(message);
  // The roof is recorded on the home profile, not as a tracked item, so a home with no items can still have one.
  const profileRoofYear = roofNamed ? property?.roofReplacementYear ?? null : null;
  if (inventoryCount === 0 && !profileRoofYear) {
    return notice('ITEM_FUNDING_INVENTORY_REQUIRED', 'item-funding-empty', 'Add the item to your home first',
      'A savings goal needs the item’s age and condition. Add the roof, HVAC, water heater or appliance to your home and I’ll work out what to put aside.',
      canManage ? [{ ...inventoryAddItemAction(), label: 'Add an inventory item' }] : []);
  }

  let analysis: any = await homeCapitalTimelineService.getLatestTimeline(propertyId);
  const targetYears = target ? Math.ceil(target.months / 12) : 0;
  const needsLongerHorizon = analysis != null && targetYears > (analysis.horizonYears ?? 10) && (analysis.horizonYears ?? 10) < 10;
  if ((!analysis || isCapitalTimelineAnalysisStale(analysis, financialContext.contextVersion) || needsLongerHorizon) && property) {
    analysis = await homeCapitalTimelineService.runTimeline(propertyId, property.homeownerProfileId, targetYears > 5 ? 10 : (analysis?.horizonYears ?? 10), {
      assumptionSetId: typeof analysis?.inputsSnapshot?.assumptionSetId === 'string' ? analysis.inputsSnapshot.assumptionSetId : undefined,
      createdByUserId: userId, propertyContextVersion: capitalContext.contextVersion, awaitReserveFundSync: true,
    });
  }
  const timelineItems: any[] = Array.isArray(analysis?.items) ? [...analysis.items] : [];
  if (profileRoofYear && !timelineItems.some((item) => item.category === 'ROOF')) {
    timelineItems.push(profileRoofTimelineItem({ roofReplacementYear: profileRoofYear, now, growthRate: growthRateOf(analysis), roofDefault: capitalCategoryDefault('ROOF') }));
  }
  // An item opened by its own card is that item, whatever it is called: two fridges are never a question back.
  const named = itemId ? [] : namedFundingTerms(message);
  const everything = !itemId && wantsAllFundingItems(message);
  const choice = itemId
    ? { items: timelineItems.filter((item) => item.inventoryItemId === itemId), ambiguous: false }
    : everything
    ? { items: timelineItems.filter((item) => !target || new Date(item.windowStart) <= target.date), ambiguous: false }
    : chooseFundingItems(message, selectFundingItems(message, timelineItems.map((item) => ({ ...item, name: item.inventoryItem?.name ?? words(item.category) }))));
  const matched = choice.items;
  if (!matched.length && itemId) {
    return notice('ITEM_FUNDING_ITEM_NOT_ON_TIMELINE', 'item-funding-no-item', 'This item isn’t in your capital timeline',
      `The timeline covers what your home is expected to need in the next ${analysis?.horizonYears ?? 10} years. This item may be expected to last longer than that, or may have been left out of the timeline, so I can’t say what to put aside for it.`,
      [{ id: ITEM_FUNDING_ACTION_IDS.CAPITAL_PLAN, label: 'Show my full capital plan', interactionType: 'START_WORKFLOW' as const, message: 'Show my capital reserve plan.', operationId: 'CAPITAL_RESERVE_PLAN' as const, style: 'SECONDARY' as const }]);
  }
  if (!matched.length) {
    const spoken = named.length ? namedFundingTerms(message)[0] : null;
    return notice('ITEM_FUNDING_ITEM_NOT_ON_TIMELINE', 'item-funding-no-item',
      spoken ? `I don’t see a ${spoken} in your capital timeline` : 'Tell me which item to plan for',
      spoken
        ? `Your timeline covers the next ${analysis?.horizonYears ?? 10} years of the systems and appliances in your home. If the ${spoken} is not recorded, add it with its age and condition and I’ll work out what to put aside.`
        : 'Name the roof, HVAC, water heater or appliance, or ask about all your big replacements, and give a date such as “in 5 years”.',
      canManage ? [{ ...inventoryAddItemAction(), label: spoken ? `Add a ${spoken} to my home` : 'Add an inventory item' }] : []);
  }

  if (choice.ambiguous) {
    return notice('ITEM_FUNDING_ITEM_AMBIGUOUS', 'item-funding-ambiguous', `Which ${spokenFundingTerm(message) ?? 'item'} do you mean?`, fundingItemAmbiguityBody(matched.map((item: any) => item.name)), []);
  }
  const [fund, lineItems, contributionPage]: any[] = await Promise.all([
    homeReserveFundService.getSummary(propertyId),
    homeReserveFundService.listLineItems(propertyId),
    homeReserveFundService.listContributions(propertyId, { limit: 100 }),
  ]);
  const posture = (['CONSERVATIVE', 'MODERATE', 'AGGRESSIVE'].includes(fund.posture) ? fund.posture : 'MODERATE') as FundingPosture;
  const activeLines: any[] = lineItems.filter((line: any) => line.status === 'ACTIVE');
  const lineByTimelineItem = new Map<string, any>(activeLines.map((line) => [line.timelineItemId, line]));
  const fundTargetTotalCents = activeLines.reduce((sum, line) => sum + (line.targetCostCents ?? 0), 0);
  const deposits = depositsPerMonth(contributionPage.items ?? [], now);

  const fundingItems: FundingTimelineItem[] = matched.map((item) => {
    const line = lineByTimelineItem.get(item.id);
    const min = item.estimatedCostMinCents ?? item.estimatedCostMaxCents ?? 0;
    const max = item.estimatedCostMaxCents ?? item.estimatedCostMinCents ?? 0;
    return {
      id: item.id, name: item.inventoryItem?.name ?? words(item.category),
      windowStart: new Date(item.windowStart), windowEnd: new Date(item.windowEnd), costMinCents: min, costMaxCents: max,
      targetCents: line ? line.targetCostCents : pointEstimate(min, max, posture),
      setAsideCents: line ? line.allocatedBalanceCents : 0,
    };
  });
  const fromProfile = matched.some((item) => item.fromProfile === true);
  const missingCost = fundingItems.some((item) => item.costMinCents === 0 && item.costMaxCents === 0);
  const growthRate = growthRateOf(analysis);
  const plan = buildFundingPlan({
    now, items: fundingItems, posture, targetDate: target?.date ?? null, horizonMode: everything, growthRate,
    depositsPerMonthCents: deposits.depositCount > 0 ? deposits.perMonthCents : null, fundTargetTotalCents,
  });
  const matchedWithNames = matched.map((item) => ({ ...item, name: item.inventoryItem?.name ?? words(item.category) }));
  const spokenNamedItems = !everything
    ? [...new Set(named.filter((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(message)))]
    : [];
  const missingNamedTerms = spokenNamedItems.filter((term) => !selectFundingItems(term, matchedWithNames).length);

  const names = list(plan.items.map((item) => item.name));
  const whenQuestion = roofReplacementWhenPattern.test(message);
  const when = target ? target.label : `around ${humanDate(plan.planningDate)}`;
  // Today's money through the same shared function the replacement-cost answer uses, so the two answers show one cost and the date it is
  // grown to (browser run 2026-12-13: $11,500 there; $23,844, $14,135 and $13,560 here, with no way to see they were the same roof).
  const roofDefault = capitalCategoryDefault('ROOF');
  const today = matched.reduce((sum, item) => {
    if (item.fromProfile === true) return { minCents: sum.minCents + roofDefault.costMinCents, maxCents: sum.maxCents + roofDefault.costMaxCents };
    const bases = itemCostBases({ storedMinCents: item.estimatedCostMinCents ?? item.estimatedCostMaxCents ?? 0, storedMaxCents: item.estimatedCostMaxCents ?? item.estimatedCostMinCents ?? 0, windowStart: new Date(item.windowStart), windowEnd: new Date(item.windowEnd), growthRate, now });
    return { minCents: sum.minCents + bases.today.minCents, maxCents: sum.maxCents + bases.today.maxCents };
  }, { minCents: 0, maxCents: 0 });
  const grownMonths = Math.round(yearsBetween(now, plan.planningDate) * 12);
  const sentences: string[] = [];
  sentences.push(`To replace ${plan.items.length > 1 ? 'these' : 'your'} ${names} ${target ? when : `${when}, when your home record expects it`}, plan on about ${dollars(plan.costAtTargetCents)}${plan.items.length === 1 ? ` (range ${dollars(plan.items[0].costMinAtTargetCents)}–${dollars(plan.items[0].costMaxAtTargetCents)})` : ''}.`);
  if (grownMonths >= 6 && today.maxCents > 0) {
    sentences.push(`That is ${today.minCents === today.maxCents ? dollars(today.minCents) : `${dollars(today.minCents)}–${dollars(today.maxCents)}`} in today’s dollars, grown to ${humanDate(plan.planningDate)} at about ${(growthRate * 100).toFixed(1).replace(/\.0$/, '')}% a year.`);
  }
  if (plan.setAsideCents > 0) sentences.push(`About ${dollars(plan.setAsideCents)} of your reserve balance counts toward it, which leaves ${dollars(plan.stillToFundCents)} to fund.`);
  else sentences.push(`Nothing in your reserve balance counts toward it yet, so the whole ${dollars(plan.stillToFundCents)} is still to fund.`);
  if (plan.nearTerm) {
    sentences.push(`That is only about ${plan.months} month${plan.months === 1 ? '' : 's'} away, too soon to spread out. Plan for ${dollars(plan.stillToFundCents)} as a lump sum.`);
  } else {
    sentences.push(`Saving that over ${plan.months} months takes about ${dollars(plan.neededPerMonthCents!)} a month.`);
    if (plan.currentPerMonthCents != null) {
      sentences.push(`Based on your logged reserve deposits, I estimate about ${dollars(plan.currentPerMonthCents)} a month is going toward ${names}. Those deposits average ${dollars(deposits.perMonthCents)} a month over the last ${DEPOSIT_RATE_WINDOW_MONTHS} months, split by each item’s share of your reserve targets.`);
      sentences.push(plan.additionalPerMonthCents! > 0
        ? `Save about ${dollars(plan.additionalPerMonthCents!)} more a month.`
        : 'You are already saving enough to get there.');
    } else {
      sentences.push(`I don’t have enough logged deposits to estimate what you currently save (none in the last ${DEPOSIT_RATE_WINDOW_MONTHS} months), so I can’t say how much more to add. In total you need about ${dollars(plan.neededPerMonthCents!)} a month.`);
    }
  }
  // A monthly amount the homeowner says they can save: how long it takes at that rate, against the months to go.
  const stated = !plan.nearTerm && plan.stillToFundCents > 0 ? parseMonthlyBudget(message) : null;
  const statedMonths = stated ? Math.ceil(plan.stillToFundCents / (stated.dollars * 100)) : null;
  if (stated && statedMonths != null) {
    sentences.push(statedMonths <= plan.months
      ? `At the ${stated.label} you mentioned, you would have it in about ${statedMonths} month${statedMonths === 1 ? '' : 's'}, within the ${plan.months} you have.`
      : `At the ${stated.label} you mentioned, it would take about ${statedMonths} months, which is ${statedMonths - plan.months} more than the ${plan.months} you have.`);
  }
  const sooner = plan.items.filter((item) => item.modelExpectsSooner);
  if (sooner.length) sentences.push(`Your home record expects ${list(sooner.map((item) => item.name))} to need replacing as early as ${humanDate(sooner.reduce((a, b) => (a.windowStart < b.windowStart ? a : b)).windowStart)}, sooner than you planned.`);
  if (missingNamedTerms.length) sentences.push(`Note: ${list(missingNamedTerms)} ${missingNamedTerms.length === 1 ? 'is' : 'are'} not in your capital timeline yet, so this estimate covers ${names} only.`);
  if (missingCost) sentences.push('One item has no cost estimate yet, so its share is counted as $0.');

  const needsMore = !plan.nearTerm && (plan.additionalPerMonthCents ?? 0) > 0;
  const shareSubject = plan.items.length > 1 ? 'These items’ combined share' : 'This item’s share';
  const rows = [
    { id: 'cost', values: { measure: `Cost ${target ? target.label : 'at the expected window'}`, amount: dollars(plan.costAtTargetCents), how: target && !everything ? `Timeline estimate taken back to today’s money and grown ${(growthRate * 100).toFixed(1)}% a year to your date` : 'Home Capital Timeline estimate, priced at each item’s expected window' } },
    { id: 'set-aside', values: { measure: 'Already set aside', amount: dollars(plan.setAsideCents), how: `${shareSubject}, by cost, of your recorded reserve balance` } },
    { id: 'still', values: { measure: 'Still to fund', amount: dollars(plan.stillToFundCents), how: 'Cost minus what is set aside' } },
    { id: 'months', values: { measure: 'Months to go', amount: String(plan.months), how: target ? 'From today to your date' : 'From today to the start of the expected window' } },
    ...(plan.nearTerm ? [] : [
      { id: 'needed', values: { measure: 'Needed per month', amount: dollars(plan.neededPerMonthCents!), how: 'Still to fund divided by months to go' } },
      { id: 'current', values: { measure: 'Estimated going toward it now', amount: plan.currentPerMonthCents == null ? 'Not enough logged deposits' : dollars(plan.currentPerMonthCents), how: `Average logged reserve deposit over ${DEPOSIT_RATE_WINDOW_MONTHS} months, by ${plan.items.length > 1 ? 'these items’ combined share' : 'this item’s share'} of the reserve targets` } },
      { id: 'additional', values: { measure: 'Additional per month', amount: plan.additionalPerMonthCents == null ? 'Unknown' : dollars(plan.additionalPerMonthCents), how: plan.additionalPerMonthCents == null ? 'Needs logged reserve deposits to estimate' : 'Needed minus the estimate above' } },
      ...(stated && statedMonths != null ? [{ id: 'stated', values: { measure: `Months to fund at ${stated.label}`, amount: String(statedMonths), how: 'Still to fund divided by the monthly amount you gave' } }] : []),
    ]),
  ];
  const itemRows = plan.items.map((item) => ({
    id: item.id,
    values: {
      item: item.name,
      window: `${humanDate(item.windowStart)}–${humanDate(item.windowEnd)}`,
      cost: `${dollars(item.costMinAtTargetCents)}–${dollars(item.costMaxAtTargetCents)}`,
      funded: dollars(item.setAsideCents),
    },
  }));

  const blocks: AskPresentationBlock[] = [
    {
      type: 'SUMMARY', id: 'item-funding-summary',
      title: whenQuestion && plan.items.length === 1 ? `${names}: expected to need replacing ${humanDate(plan.items[0].windowStart)}–${humanDate(plan.items[0].windowEnd)}` : plan.nearTerm ? `${names}: about ${dollars(plan.stillToFundCents)} needed soon` : needsMore ? `${names}: save about ${dollars(plan.additionalPerMonthCents!)} more a month` : plan.currentPerMonthCents == null ? `${names}: about ${dollars(plan.neededPerMonthCents!)} a month in total` : `${names}: you are on track`,
      body: sentences.join(' '), tone: needsMore || plan.nearTerm ? 'CAUTION' : 'DEFAULT',
      bullets: [
        { label: 'Replacement cost', body: `About ${dollars(plan.costAtTargetCents)}${plan.items.length === 1 ? ` (range ${dollars(plan.items[0].costMinAtTargetCents)}–${dollars(plan.items[0].costMaxAtTargetCents)})` : ''} ${target ? when : `around ${humanDate(plan.planningDate)}`}.` },
        { label: 'Already set aside', body: plan.setAsideCents > 0 ? `${dollars(plan.setAsideCents)} counts toward this goal; ${dollars(plan.stillToFundCents)} remains.` : `$0 counts toward this goal; ${dollars(plan.stillToFundCents)} remains.` },
        { label: plan.nearTerm ? 'Needed soon' : 'Monthly target', body: plan.nearTerm ? `${dollars(plan.stillToFundCents)} as a lump sum because the target is only about ${plan.months} month${plan.months === 1 ? '' : 's'} away.` : `${dollars(plan.neededPerMonthCents!)} a month for ${plan.months} months.` },
        { label: 'Current saving pace', body: plan.currentPerMonthCents == null ? `Unknown—there are not enough logged deposits from the last ${DEPOSIT_RATE_WINDOW_MONTHS} months.` : `${dollars(plan.currentPerMonthCents)} a month is estimated to be going toward ${names}${plan.additionalPerMonthCents! > 0 ? `; add about ${dollars(plan.additionalPerMonthCents!)} more a month` : '; no additional amount is needed'}.` },
        ...(missingNamedTerms.length ? [{ label: 'Not on capital timeline', body: `${list(missingNamedTerms)} ${missingNamedTerms.length === 1 ? 'is' : 'are'} not in your capital timeline yet, so this estimate covers ${names} only.` }] : []),
      ],
      actions: [
        { id: ITEM_FUNDING_ACTION_IDS.CAPITAL_PLAN, label: 'Show my full capital plan', interactionType: 'START_WORKFLOW' as const, message: 'Show my capital reserve plan.', operationId: 'CAPITAL_RESERVE_PLAN' as const, style: 'SECONDARY' as const },
        ...(canManage ? [{ id: RESERVE_FUND_ACTION_IDS.ADD_CONTRIBUTION, label: 'Log a reserve deposit', interactionType: 'START_WORKFLOW' as const, message: RESERVE_FUND_COMMAND_MESSAGE, operationId: 'RESERVE_FUND_COMMAND' as const, actionId: RESERVE_FUND_ACTION_IDS.ADD_CONTRIBUTION, style: 'SECONDARY' as const }] : []),
      ],
    },
    { type: 'TABLE', id: 'item-funding-steps', title: 'How this was worked out', description: 'Each line comes from your capital timeline, your reserve fund, or simple arithmetic on the lines above it.', columns: [{ key: 'measure', label: 'Measure' }, { key: 'amount', label: 'Amount' }, { key: 'how', label: 'Where it comes from' }], rows, actions: [] },
    { type: 'TABLE', id: 'item-funding-items', title: plan.items.length > 1 ? 'Items included' : 'The item', description: 'The expected window is the Home Capital Timeline’s estimate from the item’s age and condition.', columns: [{ key: 'item', label: 'Item' }, { key: 'window', label: 'Expected window' }, { key: 'cost', label: 'Cost range' }, { key: 'funded', label: 'Set aside' }], rows: itemRows, actions: [] },
    { type: 'EVIDENCE', id: 'item-funding-evidence', title: 'Sources and freshness', items: [
      { label: 'Home Capital Timeline', source: `${plan.items.length} item${plan.items.length === 1 ? '' : 's'}, ${analysis?.horizonYears ?? 10}-year horizon`, observedAt: analysis?.computedAt?.toISOString?.() ?? null },
      ...(fromProfile ? [{ label: 'Home profile', source: 'Roof year on your home profile, with the capital timeline’s roof default for life and cost (no tracked roof item)', observedAt: null }] : []),
      { label: 'Reserve Fund', source: `Self-reported balance and ledger, ${posture.toLowerCase()} planning style`, observedAt: fund.lastRecalculatedAt?.toISOString?.() ?? null },
    ] },
    { type: 'BOUNDARY', id: 'item-funding-boundary', title: 'Planning figure—not a quote', body: 'Actual prices depend on materials, labor, permits and when you do the work. The reserve ledger is self-reported and is not connected to a bank.', severity: 'INFO', suggestions: [] },
  ];

  return {
    status: analysis?.confidence === 'LOW' || missingCost || fromProfile ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: analysis?.confidence === 'LOW' ? 'ITEM_FUNDING_LOW_CONFIDENCE' : missingCost ? 'ITEM_FUNDING_COST_MISSING' : fromProfile ? 'ITEM_FUNDING_FROM_PROFILE' : undefined,
    contextVersion: capitalContext.contextVersion,
    parameters: { itemTimelineIds: plan.items.map((item) => item.id), planningDate: plan.planningDate.toISOString(), planningDateFromHomeowner: plan.planningDateFromHomeowner },
    blocks, suggestions: [],
  };
}

registerCapabilityHandler('capital-item-funding.goal', async (envelope) => itemFundingGoalResult(
  envelope.userId, envelope.propertyId!, envelope.message, new Date(), envelope.launchContext?.entityType === 'INVENTORY_ITEM' ? envelope.launchContext.entityId ?? null : null,
));
