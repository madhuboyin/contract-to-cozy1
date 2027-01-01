const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// Compare and decide with yearly costs missing (FRD v1.691): no break-even year in any scenario, and no leader in the headline.
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { SellHoldRentService } = require('../../src/services/sellHoldRent.service.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { breakEvenAnalysisFromDto, breakEvenWhatIfFromDtos } = require('../../src/services/ask/handlers/refinance.handler.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const evaluate = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
const { sellHoldRentDecisionFamilyAdapter } = require('../../src/services/decisionPlatform/domainSnapshotAdapters.ts');

const breakEven = (missingCosts, over = {}) => ({
  ownershipCostContext: { calculationFingerprint: 'fp' },
  input: { propertyId: 'p1', years: 10, addressLabel: '1 Main St', state: 'NJ', zipCode: '08540', overrides: {} },
  current: { homeValueNow: 500000, appreciationRate: 0.01, annualExpensesNow: 9000, debtMode: 'OFF' },
  projection: [{ year: 2027, annualExpenses: 9000, annualAppreciationGain: 5000, cumulativeExpenses: 9000, cumulativeAppreciationGain: 5000, netCumulative: -4000 }],
  breakEven: { status: 'NOT_REACHED', reached: false, breakEvenYearIndex: null, breakEvenCalendarYear: null, netAtBreakEven: null },
  sensitivity: { conservative: { breakEvenYearIndex: null, netAtHorizon: -60000 }, base: { breakEvenYearIndex: null, netAtHorizon: -20000 }, optimistic: { breakEvenYearIndex: 8, netAtHorizon: 12000 }, rangeLabel: 'wide' },
  events: [], rollup: { netAtHorizon: -20000, cumulativeExpensesAtHorizon: 100000, cumulativeAppreciationAtHorizon: 80000 }, drivers: [],
  meta: { generatedAt: '2026-12-31T00:00:00.000Z', dataSources: [], notes: [], confidence: 'MEDIUM', ...(missingCosts ? { missingCosts } : {}) }, ...over,
});
const found = (result, id) => result.blocks.find((block) => block.id === id);

test('a scenario that only breaks even without the missing costs gives no year; the ones that never do still say so', () => {
  const result = breakEvenAnalysisFromDto(breakEven(['Property tax', 'Utilities']), 'p1');
  for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
  assert.deepEqual(found(result, 'break-even-sensitivity').rows.map((row) => row.values.breakEven), ['Not within 10 years', 'Not within 10 years', 'Not known yet']);
  assert.match(found(result, 'break-even-sensitivity').description, /can’t say when/);
  assert.doesNotMatch(JSON.stringify(result.blocks), /Year 8|year 8|1 of 3 scenarios/);
  assert.match(result.blocks[0].title, /^Not projected to break even within 10 years/);
  assert.match(result.blocks[0].body, /Not counted yet: property tax and utilities\. Adding them could only push break-even later/);
  assert.deepEqual(result.blocks[0].actions.map((action) => action.label), ['Add missing costs']);
  assert.match(found(result, 'break-even-limitations').body, /property tax and utilities/);
  assert.equal(found(result, 'break-even-metrics').metrics[0].value, 'Not reached');
});

test('with every cost on file the optimistic year is still given, and a what-if keeps the way to add costs', () => {
  const result = breakEvenAnalysisFromDto(breakEven(), 'p1');
  assert.equal(found(result, 'break-even-sensitivity').rows[2].values.breakEven, 'Year 8');
  assert.deepEqual(result.blocks[0].actions, []);
  const whatIf = breakEvenWhatIfFromDtos(breakEven(['Utilities']), breakEven(['Utilities']), { appreciationRate: 0.02 }, 'p1');
  assert.deepEqual(whatIf.blocks[0].actions.map((action) => action.label), ['Add missing costs']);
});

const comparison = (winner, missingCosts, ranked = true) => ({
  input: { propertyId: 'p1', years: 5, overrides: {} },
  current: { homeValueNow: 500000, homeValueDisclosure: 'Recorded', appreciationRate: 0.03, monthlyRentNow: 3000, livingElsewhereMonthly: 2000, livingElsewhereSource: 'ENTERED', sellingCostRate: 0.06, rentGrowthRate: 0.03, vacancyRate: 0.06, managementRate: 0.08, mortgageBalanceNow: null, mortgageAnnualRate: null, remainingTermMonths: null },
  scenarios: { sell: { netProceeds: 470000, projectedSalePrice: 500000, sellingCosts: 30000 }, hold: { net: 20000, appreciationGain: 1, totalOwnershipCosts: 1 }, rent: { net: 45000, totalRentalIncome: 1, rentalOverheads: { vacancyLoss: 0, managementFees: 0 } } },
  projection: [], drivers: [], recommendation: { winner, ranked, rationale: ['The usual reason.'], confidence: 'MEDIUM', comparableNet: { sell: 1000, hold: 20000, rent: 45000 } },
  meta: { generatedAt: '2026-12-31T00:00:00.000Z', dataSources: ['x'], notes: [], ...(missingCosts ? { missingCosts } : {}) },
});
const real = { outcome: SellHoldRentService.prototype.estimateOutcome, access: propertyAccess.resolvePropertyAccess, evaluate: evaluate.evaluateFeatureContext, thread: sellHoldRentDecisionFamilyAdapter.selectThread };
test.after(() => { SellHoldRentService.prototype.estimateOutcome = real.outcome; propertyAccess.resolvePropertyAccess = real.access; evaluate.evaluateFeatureContext = real.evaluate; sellHoldRentDecisionFamilyAdapter.selectThread = real.thread; });
async function ask(analysis, message = 'Should I sell, hold, or rent this home?') {
  SellHoldRentService.prototype.estimateOutcome = async () => ({ status: 'OK', value: analysis });
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  evaluate.evaluateFeatureContext = async () => ({ requirements: [], contextVersion: 'c1' });
  sellHoldRentDecisionFamilyAdapter.selectThread = async () => ({ kind: 'NONE' });
  const result = await capabilityInvoke('SELL_HOLD_RENT_ANALYSIS', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });
  for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
  return result;
}

test('missing costs lead the answer: how many, what they could change, and adding them first', async () => {
  const result = await ask(comparison('RENT', ['Property tax', 'Utilities']));
  const [summary] = result.blocks;
  assert.equal(summary.title, 'Your comparison is incomplete');
  assert.match(summary.body, /^2 ownership costs are missing: property tax and utilities\. Renting out shows the highest estimate so far, but selling could overtake it/);
  assert.deepEqual(summary.chips.map((chip) => chip.label), ['medium confidence', '5-year horizon'], 'no amount in the headline');
  assert.deepEqual([summary.actions[0].label, summary.actions[0].style], ['Add missing costs', 'PRIMARY']);
  const strip = found(result, 'sell-hold-rent-comparison');
  assert.equal(strip.title, 'Illustrative comparison over 5 years');
  assert.equal(strip.options[2].badge.label, 'Highest so far');
  assert.match(found(result, 'sell-hold-rent-keep-in-mind').body, /^The usual reason\./);
  assert.match((await ask(comparison('HOLD', ['Utilities']))).blocks[0].body, /^1 ownership cost is missing: utilities\. Keeping shows/);
});

test('when selling leads, missing costs can only widen its lead, and the answer says that', async () => {
  const { body } = (await ask(comparison('SELL', ['Utilities']))).blocks[0];
  assert.match(body, /can only widen its lead/);
  assert.doesNotMatch(body, /could overtake|could change/);
});

test('with nothing missing a leader is named as before, and with living costs unknown none is', async () => {
  const whole = await ask(comparison('RENT'));
  assert.match(whole.blocks[0].title, /^Renting the home out currently leads/);
  assert.equal(found(whole, 'sell-hold-rent-comparison').title, 'Over 5 years');
  const open = await ask(comparison('RENT', ['Utilities'], false));
  assert.match(open.blocks[0].title, /^Add what living somewhere else/);
  assert.equal(found(open, 'sell-hold-rent-comparison').title, 'Over 5 years');
  assert.doesNotMatch((await ask(comparison('RENT', ['Utilities']), 'How much rent can I charge?')).blocks[0].body, /currently leads/);
});
