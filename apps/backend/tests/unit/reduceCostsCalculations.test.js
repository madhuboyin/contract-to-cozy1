const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// Two figures that were wrong (FRD v1.682): a mortgage payment that includes tax and insurance, and a bill on an "Other" schedule taken as monthly.
const { principalAndInterest } = require('../../src/services/tools/mortgageMath.ts');
const { calcRefinanceScenario } = require('../../src/refinanceRadar/engine/refinanceCalculation.engine.ts');
const { recordedPaymentNote } = require('../../src/services/ask/support/financingProfileCommand.ts');
const { amountToMonthly, amountToAnnual, billingIntervalMonths } = require('../../src/services/homeSavings/helpers.ts');
const { parseSavingsPlanAnswer, savingsPlanPayload, savingsRecurringRow } = require('../../src/services/ask/support/savingsRecurringSetup.ts');

const loan = { loanBalance: 320_000, currentRatePct: 2.6, remainingTermMonths: 240 };
const near = (value, expected, by = 5) => assert.ok(Math.abs(value - expected) <= by, `${value} is not near ${expected}`);

test('moving a 2.6% loan to 7.21% is never shown as a saving because the recorded payment includes tax and insurance', () => {
  const sooner = calcRefinanceScenario({ ...loan, currentMonthlyPayment: 2_600, targetRatePct: 7.21, targetTermMonths: 180, closingCostUsd: 6_000 });
  near(sooner.currentMonthlyPayment, 1_711);
  near(sooner.lifetimeSavings, -119_800, 100);
  assert.equal(sooner.payoffDeltaMonths, -60);
  const thirty = calcRefinanceScenario({ ...loan, currentMonthlyPayment: 2_600, targetRatePct: 7.21, targetTermMonths: 360, closingCostUsd: 6_000 });
  near(thirty.monthlySavings, -463);
  assert.equal(thirty.breakEvenMonths, null);
});

test('a recorded payment that fits the loan is used as recorded', () => {
  assert.equal(calcRefinanceScenario({ ...loan, currentMonthlyPayment: 1_725, targetRatePct: 2, targetTermMonths: 240 }).currentMonthlyPayment, 1_725);
  assert.equal(principalAndInterest({ balanceNow: 320_000, annualRate: 0.026, remainingTermMonths: 240 }).recordedFits, null);
});

test('the mismatch is explained, and only when there is one', () => {
  const profile = { currentMortgageBalanceCents: 32_000_000, interestRateBps: 260, remainingTermMonths: 240, monthlyPaymentCents: 260_000 };
  assert.match(recordedPaymentNote(profile), /\$2,600 a month.*about \$1,711.*may include property tax, insurance/);
  assert.match(recordedPaymentNote({ ...profile, monthlyPaymentCents: 100_000 }), /may be out of date/);
  assert.equal(recordedPaymentNote({ ...profile, monthlyPaymentCents: 171_100 }), null);
  assert.equal(recordedPaymentNote({ ...profile, monthlyPaymentCents: null }), null);
  assert.equal(recordedPaymentNote(null), null);
});

test('a bill on another schedule is spread over that schedule, and is unknown without one', () => {
  assert.equal(amountToMonthly(600, 'OTHER', 6), 100);
  assert.equal(amountToAnnual(600, 'OTHER', 6), 1_200);
  assert.equal(amountToMonthly(600, 'OTHER'), undefined);
  assert.equal(amountToAnnual(600, 'OTHER'), undefined);
  assert.equal(amountToMonthly(90, 'QUARTERLY', 6), 30, 'a named schedule ignores a leftover interval');
  assert.equal(billingIntervalMonths({ billingIntervalMonths: 0 }), undefined);
});

test('the plan form needs the interval for Other, keeps it with the plan, and says it on the row', () => {
  const plan = { billingCadence: 'OTHER', amount: 600 };
  assert.equal(parseSavingsPlanAnswer('INTERNET', plan).success, false);
  const parsed = parseSavingsPlanAnswer('INTERNET', { ...plan, billingInterval: 'TWICE_A_YEAR' });
  assert.deepEqual(savingsPlanPayload('INTERNET', parsed.data).planDetailsJson, { billingIntervalMonths: 6 });
  assert.equal(savingsPlanPayload('ELECTRICITY_GAS', { ...parsed.data, rateType: 'FIXED' }).planDetailsJson.rateType, 'FIXED');
  assert.equal(parseSavingsPlanAnswer('INTERNET', { billingCadence: 'MONTHLY', amount: 60, billingInterval: 'WEEKLY' }).data.billingInterval, undefined);
  const row = (planDetailsJson) => savingsRecurringRow('INTERNET', { status: 'CONNECTED', account: { amount: 600, billingCadence: 'OTHER', planDetailsJson } }, { money: (v) => `$${v}`, date: () => null }).meta;
  assert.ok(row({ billingIntervalMonths: 6 }).includes('$600 twice a year'));
  assert.ok(row(null).some((entry) => /say how often you are billed/.test(entry)));
});

test('the savings answer says what was found, or what is still needed to find anything', () => {
  const { savingsAnswerLines, savingsRelatedItems, largestCostLines } = require('../../src/services/ask/handlers/savingsOwnership.handler.ts');
  const plan = (key, monthlyAmount) => ({ category: { key }, account: { monthlyAmount } });
  const lines = (over) => savingsAnswerLines({ categories: [], best: 0, available: 0, analyzed: true, ...over });
  assert.equal(lines({}).headline, 'Add a bill to start finding savings');
  const some = lines({ categories: [plan('HOME_INSURANCE', 154), plan('HOME_WARRANTY', null)] });
  assert.equal(some.headline, 'No savings found so far');
  assert.match(some.supportLine, /1 of your 4 recurring costs has a price to compare\. Add what you pay for home warranty/);
  assert.doesNotMatch(lines({ analyzed: false, categories: [plan('HOME_INSURANCE', 154)] }).headline, /No savings/, 'nothing was compared, so nothing was ruled out');
  assert.match(lines({ best: 240 }).headline, /about \$240 a year/);
  for (const answer of [lines({}), some, lines({ best: 240 }), lines({ available: 2 })]) assert.ok(answer.supportLine.length <= 240);
  assert.deepEqual(savingsRelatedItems([{ domain: 'COVERAGE', summary: 'HVAC' }])[0].meta, ['A possible cost, not a saving']);
  assert.equal(largestCostLines([{ label: 'Home insurance', monthlyAmountCents: 15400 }], ['HOA', 'Utilities']).headline, 'Home insurance is the only cost recorded so far, about $154 a month');
});
