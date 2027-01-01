// Compare and decide follow-ups (FRD v1.688): premium periods and insurers, current settings in a scenario, plain notes, short option names and who is told the counts.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');

const { prisma } = require('../../src/lib/prisma.ts');
const start = require('../../src/services/ask/support/negotiationShieldStart.ts');
const { negotiationGap, negotiationShieldStartResult } = require('../../src/services/ask/handlers/negotiationShieldStart.handler.ts');
const scenario = require('../../src/services/ask/support/doNothingScenarioCommand.ts');
const { currentDeductible } = require('../../src/services/ask/handlers/doNothingScenarioCommands.handler.ts');
const { breakEvenNotes } = require('../../src/services/ask/support/breakEvenNotes.ts');
const { nameUnder } = require('../../src/services/ask/handlers/homeUpgradePlanner.handler.ts');
const { loadHomeRecordCounts } = require('../../src/services/ask/askDiscoveryIndicators.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');

/** Puts stand-ins on prisma for one call and takes them off again. */
async function withModels(models, run) {
  const saved = Object.fromEntries(Object.keys(models).map((key) => [key, prisma[key]]));
  Object.assign(prisma, models);
  try { return await run(); } finally { Object.assign(prisma, saved); }
}

test('a premium for part of a year also says what the increase comes to over a year', () => {
  const type = 'INSURANCE_PREMIUM_INCREASE';
  assert.deepEqual(negotiationGap(type, { priorPremium: 150, newPremium: 175, premiumPeriod: 'MONTH' }), [{ label: 'Increase', value: '$25 (16.7%)' }, { label: 'Increase over a year', value: '$300' }]);
  assert.equal(negotiationGap(type, { priorPremium: 1800, newPremium: 2100, premiumPeriod: 'YEAR' }).length, 1);
  assert.equal(negotiationGap(type, { priorPremium: 1800, newPremium: 2100 }).length, 1, 'nothing is worked out for a period nobody gave');
  assert.equal(start.parseNegotiationStartAnswer(type, { title: 'Renewal', premiumPeriod: 'YEAR' }).reason, 'NO_DETAIL', 'a period alone is nothing to review');
  assert.equal(start.parseNegotiationStartAnswer(type, { title: 'Renewal', newPremium: 10, premiumPeriod: 'WEEK' }).success, false);
});

test('one policy fills the renewal in; several offer their insurers, each with its price unless it has two', async () => {
  const saved = propertyAccess.resolvePropertyAccess;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'CONTRIBUTOR' });
  const form = (policies) => withModels({ insurancePolicy: { findMany: async () => policies } }, async () =>
    (await negotiationShieldStartResult('u1', 'p1', { scenarioType: 'INSURANCE_PREMIUM_INCREASE', sourceExecutionId: null })).captureRequests[0]);
  try {
    const one = await form([{ carrierName: 'State Farm', premiumAmount: 1800 }]);
    assert.deepEqual([one.currentAnswer.insurerName, one.currentAnswer.priorPremium, one.currentAnswer.premiumPeriod], ['State Farm', 1800, 'YEAR']);
    const many = await form([{ carrierName: 'State Farm', premiumAmount: 1800 }, { carrierName: 'Neptune', premiumAmount: 600 }, { carrierName: 'Neptune', premiumAmount: 700 }]);
    assert.equal(many.currentAnswer.insurerName, undefined);
    const insurer = many.inputSchema.fields.find((field) => field.key === 'insurerName').inputSchema;
    assert.deepEqual(insurer.suggestions, ['State Farm', 'Neptune']);
    assert.deepEqual(insurer.suggestionFills, { 'State Farm': [{ field: 'priorPremium', value: '1800' }, { field: 'premiumPeriod', value: 'YEAR' }] });
  } finally { propertyAccess.resolvePropertyAccess = saved; }
});

test('"Use current settings" adds nothing to a new scenario and takes an assumption back out of a saved one', () => {
  const made = scenario.parseDoNothingScenarioAnswer('CREATE', { name: 'Wait', horizonMonths: '12', skipMaintenance: 'CURRENT', skipWarranty: 'YES' });
  assert.deepEqual(made.data.inputOverrides, { skipWarranty: true });
  const edited = scenario.parseDoNothingScenarioAnswer('EDIT', { skipMaintenance: 'CURRENT' }, { skipMaintenance: true, riskTolerance: 'LOW' });
  assert.deepEqual(edited.data.inputOverrides, { riskTolerance: 'LOW' });
  assert.equal(scenario.parseDoNothingScenarioAnswer('EDIT', { skipMaintenance: 'CURRENT' }, {}).reason, 'NOTHING');
});

test('the deductible shown is the one the estimate starts from: the policy in force, else the latest', async () => {
  const now = new Date('2026-12-31T00:00:00Z'); const day = (text) => new Date(`${text}T00:00:00Z`);
  const read = (rows) => withModels({ insurancePolicy: { findMany: async () => rows } }, () => currentDeductible('p1', now));
  assert.equal(await read([{ startDate: day('2027-02-01'), expiryDate: day('2028-02-01'), deductibleAmount: 5000 }, { startDate: day('2026-02-01'), expiryDate: day('2027-02-01'), deductibleAmount: 1000 }]), 1000);
  assert.equal(await read([{ startDate: null, expiryDate: null, deductibleAmount: 2500 }]), 2500);
  assert.equal(await read([]), null);
});

test('break-even notes are in plain words, with what is missing apart from how it was worked out', () => {
  const { missing, worked } = breakEvenNotes([
    'Using the latest appraisal on record: $700,000.', 'No canonical financing profile found; break-even runs without debt context until mortgage details are added.',
    'Local home-price history was not sufficient for this time period, so the projection uses a clearly labeled 3.5% planning assumption.', 'Savings realization context applied (~$1,200/yr).',
  ]);
  assert.deepEqual(missing, ['No mortgage details are on file, so the mortgage isn’t counted.', 'Local sale prices weren’t available, so home value growth is assumed to be 3.5% a year.']);
  assert.deepEqual(worked, ['Using the latest appraisal on record: $700,000.', 'Savings you’ve already made are counted (~$1,200 a year).']);
});

test('an option drops the system its heading already names, and nothing else', () => {
  assert.equal(nameUnder('Replace Roof', 'Roof'), 'Replace');
  assert.equal(nameUnder('Wait and monitor Exterior / Siding', 'Exterior / Siding'), 'Wait and monitor');
  assert.equal(nameUnder('Roof', 'Roof'), 'Roof');
  assert.equal(nameUnder('Heat pump water heater', 'Basement water heater'), 'Heat pump water heater');
});

test('quote checks, agreed prices and the repair estimate are counted for the primary account holder alone', async () => {
  const count = { count: async () => 2 };
  const models = (primary, run) => ({
    inventoryRoom: count, inventoryItem: count, materialSpec: count, propertyMaintenanceTask: count, propertyHabit: count, homePlant: count, warranty: count, insurancePolicy: count, claim: count, homeTwinScenario: count,
    serviceRadarCheck: count, priceFinalization: count, doNothingSimulationRun: { findFirst: async () => run }, property: { findFirst: async () => (primary ? { id: 'p1' } : null) },
  });
  const pick = (c) => [c.quoteChecks, c.agreedPrices, c.repairEstimate];
  assert.deepEqual(pick(await withModels(models(true, { status: 'STALE' }), () => loadHomeRecordCounts('p1', 'u1'))), [2, 2, 'OUT_OF_DATE']);
  assert.deepEqual(pick(await withModels(models(true, null), () => loadHomeRecordCounts('p1', 'u1'))), [2, 2, 'NONE']);
  assert.deepEqual(pick(await withModels(models(false, null), () => loadHomeRecordCounts('p1', 'u2'))), [undefined, undefined, undefined]);
});
