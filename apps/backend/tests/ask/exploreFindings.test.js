const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// What the 62 Explore questions got wrong on a real phone (docs/architecture/MOBILE_APP_IMPLEMENTATION_PLAN.md, 2026-12-30).
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { confidenceWithMissingCosts } = require('../../src/services/ownershipCosts/ownershipCostConsumerProjection.service.ts');
const { missingCostNames } = require('../../src/services/ask/support/missingCosts.ts');
const { breakEvenAnalysisFromDto } = require('../../src/services/ask/handlers/refinance.handler.ts');
const { sellHoldRentComparison } = require('../../src/services/ask/handlers/sellHoldRent.handler.ts');
const { communityFromSections } = require('../../src/services/ask/handlers/communityUpdates.handler.ts');
const { dueText, homeActionShelfFacts } = require('../../src/services/ask/handlers/homeActions.handler.ts');
const { statusBoardMeta } = require('../../src/services/ask/handlers/statusBoard.handler.ts');
const { savedResultsFromPage, buildSavedViewState } = require('../../src/services/ask/handlers/savedResults.handler.ts');
const { hasOpenRecall } = require('../../src/services/guidanceEngine/settledRecallJourneys.ts');
const { activePlanCandidates } = require('../../src/services/ask/suggestedActions/activePlanCandidates.ts');
const { ApplianceOracleService: Oracle } = require('../../src/services/applianceOracle.service.ts');

const dto = (status, missingCosts) => ({
  ownershipCostContext: { calculationFingerprint: 'fp' },
  input: { propertyId: 'p1', years: 10, addressLabel: '1 Main St', state: 'NJ', zipCode: '08540', overrides: {} },
  current: { homeValueNow: 500000, appreciationRate: 0.035, annualExpensesNow: 1200, debtMode: 'OFF' },
  projection: [{ year: 2027, annualExpenses: 1200, annualAppreciationGain: 17500, cumulativeExpenses: 1200, cumulativeAppreciationGain: 17500, netCumulative: 16300 }],
  breakEven: { status, reached: status !== 'NOT_REACHED', breakEvenYearIndex: 1, breakEvenCalendarYear: 2027, netAtBreakEven: 16300 },
  sensitivity: { conservative: { breakEvenYearIndex: 1, netAtHorizon: 1 }, base: { breakEvenYearIndex: 1, netAtHorizon: 2 }, optimistic: { breakEvenYearIndex: 1, netAtHorizon: 3 }, rangeLabel: 'narrow' },
  events: [], rollup: { netAtHorizon: 160000, cumulativeExpensesAtHorizon: 14000, cumulativeAppreciationAtHorizon: 174000 }, drivers: [],
  meta: { generatedAt: '2026-12-30T00:00:00.000Z', dataSources: [], notes: [], confidence: 'LOW', ...(missingCosts ? { missingCosts } : {}) },
});

test('missing yearly costs are named, and hold the confidence down', () => {
  assert.equal(missingCostNames(['Property tax', 'HOA dues', 'Utilities']), 'property tax, HOA dues and utilities');
  assert.equal(missingCostNames(undefined), '');
  assert.equal(confidenceWithMissingCosts('HIGH', []), 'HIGH');
  assert.equal(confidenceWithMissingCosts('HIGH', [{ category: 'UTILITIES' }]), 'MEDIUM');
  assert.equal(confidenceWithMissingCosts('HIGH', [{ category: 'PROPERTY_TAX' }]), 'LOW');
  assert.equal(confidenceWithMissingCosts('MEDIUM', [{ category: 'A' }, { category: 'B' }, { category: 'C' }]), 'LOW');
});

test('break-even is not claimed while costs are missing; "not reached" still is, since more costs only push it later', () => {
  const partial = breakEvenAnalysisFromDto(dto('ALREADY_BREAKEVEN', ['Property tax', 'Utilities']), 'p1');
  for (const block of partial.blocks) AskPresentationBlockSchema.parse(block);
  assert.equal(partial.status, 'READY_WITH_LIMITATIONS');
  const text = JSON.stringify(partial.blocks);
  assert.match(text, /Too early to say when this home breaks even/);
  assert.match(text, /Not counted yet: property tax and utilities/);
  assert.match(text, /Not known yet/);
  assert.doesNotMatch(text, /already broken even|After break-even|capital events after/i);
  assert.match(text, /Add missing costs/);
  assert.deepEqual(partial.blocks.find((block) => block.type === 'TREND_CHART')?.markers ?? [], []);
  assert.match(JSON.stringify(breakEvenAnalysisFromDto(dto('ALREADY_BREAKEVEN'), 'p1').blocks), /gains more than it costs/i);
  assert.doesNotMatch(JSON.stringify(breakEvenAnalysisFromDto(dto('NOT_REACHED', ['Property tax']), 'p1').blocks), /Too early to say/);
});

test('sell, hold or rent shows the one figure the three are ranked by', () => {
  const analysis = {
    input: { propertyId: 'p1' }, scenarios: { sell: { netProceeds: 470000, projectedSalePrice: 500000, sellingCosts: 30000 }, hold: { net: 20000 }, rent: { net: 45000, totalRent: 0, rentalOverheads: { vacancyLoss: 0, managementFees: 0 } } },
    recommendation: { winner: 'RENT', rationale: [], confidence: 'LOW', comparableNet: { sell: -30000, hold: 20000, rent: 45000 } }, meta: {},
  };
  const block = sellHoldRentComparison(analysis, 10);
  const shown = JSON.stringify(block).match(/"label":"Change from today","value":"[^"]+/g).map((text) => text.split('"').pop());
  assert.deepEqual(shown, ['-$30,000', '$20,000', '$45,000']);
  assert.match(block.description, /change from what you have today/);
  // Selling and renting out are only part of the answer until living elsewhere is counted: nothing leads.
  const open = sellHoldRentComparison({ ...analysis, recommendation: { ...analysis.recommendation, ranked: false } }, 10);
  assert.ok(open.options.every((option) => !option.badge));
  assert.match(open.options[2].attributes[0].value, /before living costs/);
  assert.equal(open.options[1].attributes[0].value, '$20,000');
});

test('a date gone by was due; today is still due', () => {
  const day = (value) => value.toISOString().slice(0, 10);
  const now = new Date('2026-12-30T18:00:00.000Z');
  assert.equal(dueText('2026-12-29T00:00:00.000Z', day, now), 'Was due 2026-12-29');
  assert.equal(dueText('2026-12-30T00:00:00.000Z', day, now), 'Due 2026-12-30');
  assert.match(JSON.stringify(homeActionShelfFacts({ priority: 'NOW', timing: { dueAt: '2020-01-05T00:00:00.000Z' } }, day)), /Was due/);
});

test('with no feed at all, community says that and not "nothing to show"', () => {
  const none = (status) => ({ status, items: [], sourceNames: ['Source'], fetchedAt: '2026-12-30T00:00:00.000Z' });
  const one = communityFromSections('ALERTS', 'Metuchen', 'NJ', { events: null, alerts: none('UNSUPPORTED'), trash: null });
  assert.match(one.blocks[0].title, /no alerts feed for Metuchen/i);
  assert.doesNotMatch(one.blocks[0].body, /Nothing to show/);
  const mixed = communityFromSections('ALL', 'Metuchen', 'NJ', { events: none('NONE'), alerts: none('UNSUPPORTED'), trash: none('NO_FEED') });
  assert.match(mixed.blocks[0].body, /No upcoming events found/);
});

test('kinds Saved never lists do not make it incomplete; one that failed is named and can be tried again', () => {
  const type = (label, state, total) => ({ artifactType: label, label, state, reason: null, total, delivered: 0 });
  const page = (types) => ({ total: null, totalScope: 'PARTIAL', partial: true, delivered: 0, nextCursor: null, truncated: false, archived: false, counts: { active: 0, archived: 0 },
    filterOptions: { types: [], freshness: [] }, types, rows: [], generatedAt: '2026-12-30T00:00:00.000Z' });
  const state = { archived: false, type: null, freshness: null, limit: 10, search: null };
  const answer = (types) => savedResultsFromPage({ page: page(types), state, viewState: buildSavedViewState(null, state) });
  const pending = answer([type('Quote comparisons', 'AVAILABLE', 0), type('Moving plans', 'UNAVAILABLE', null)]);
  assert.equal(pending.status, 'ANSWERED');
  assert.equal(pending.blocks[0].headline, 'Nothing is saved for this home yet.');
  assert.equal(pending.blocks.some((block) => block.id === 'saved-results-partial'), false);
  assert.match(pending.blocks.at(-1).body, /Moving plans are kept with their own tools/);
  const failed = answer([type('Quote comparisons', 'FAILED', null), type('Moving plans', 'UNAVAILABLE', null)]);
  assert.equal(failed.status, 'READY_WITH_LIMITATIONS');
  assert.match(failed.blocks[0].headline, /Quote comparisons could not be read just now/);
  assert.match(JSON.stringify(failed), /"label":"Try again","message":"Now show all saved results with no filters"/);
});

test('a recall journey ends with its recall, and one that cannot be checked is kept', () => {
  const journey = { journeyTypeKey: 'recall_safety_resolution', inventoryItemId: 'i1', primarySignal: { sourceEntityType: 'RECALL_MATCH', sourceEntityId: 'm1' } };
  assert.equal(hasOpenRecall(journey, []), false);
  assert.equal(hasOpenRecall(journey, [{ id: 'm1', inventoryItemId: null }]), true);
  assert.equal(hasOpenRecall(journey, [{ id: 'm2', inventoryItemId: 'i1' }]), true, 'another open recall on the same item');
  assert.equal(hasOpenRecall(journey, [{ id: 'm3', inventoryItemId: 'i9' }]), false);
  assert.equal(hasOpenRecall({ journeyTypeKey: 'recall_safety_resolution' }, []), true);
});

test('each guided journey is offered by name, once', async () => {
  const labels = (await activePlanCandidates({ propertyId: 'p1' }, async () => ({ sellHoldRentActive: false, hvacThreads: [], guidanceJourneys: [
    { id: 'a', contextVersion: '1', title: 'Replace the dishwasher' }, { id: 'b', contextVersion: '1', title: 'Replace the dishwasher' }, { id: 'c', contextVersion: '1' },
  ] }))).map((candidate) => candidate.label);
  assert.deepEqual(labels, ['Continue: Replace the dishwasher', 'Continue an active guide']);
});

test('an appliance has one age: whole years since the day it was bought', async () => {
  const bought = new Date(); bought.setFullYear(bought.getFullYear() - 9); bought.setDate(bought.getDate() + 40); // 8.9 years: the calendar years are 9 apart
  const result = await Oracle.prototype.analyzeSingleAppliance.call(Object.assign(Object.create(Oracle.prototype), {}),
    { id: 'i1', name: 'Dishwasher', assetType: 'DISHWASHER', category: 'APPLIANCE', installationYear: bought.getFullYear(), purchasedOn: bought }, {}, false);
  assert.equal(result.currentAge, 8);
  assert.equal(result.remainingLife, result.expectedLife - 8);
  assert.ok(statusBoardMeta({ ageYears: 8.8 }).includes('8 yr old'));
});
