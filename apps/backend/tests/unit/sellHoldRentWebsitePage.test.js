const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// Sell, keep or rent has two views (FRD v1.691). Ask weighs living elsewhere and what sale proceeds could earn. The website's page keeps the comparison it
// showed before that was added: its figures below were checked against that earlier code for 1,440 combinations of inputs. Real estimate(), stubbed data.

const prismaModule = require('../../src/lib/prisma.ts');
const toolOverrides = require('../../src/services/toolOverride.service.ts');
const canonicalFinance = require('../../src/services/canonicalFinanceAdapter.service.ts');
const { ownershipCostConsumerProjectionService } = require('../../src/services/ownershipCosts/ownershipCostConsumerProjection.service.ts');
const { SellHoldRentService } = require('../../src/services/sellHoldRent.service.ts');

const originals = { prisma: prismaModule.prisma, list: toolOverrides.listToolOverrides, mortgage: canonicalFinance.getCanonicalMortgage, projection: ownershipCostConsumerProjectionService.getProjection };
let rows;
let resolverCalls;

const GLOBAL = { appreciationRate: 0.04, inflationRate: 0.035, rentGrowthRate: 0.03, interestRate: 0.065, propertyTaxGrowthRate: 0.035, insuranceGrowthRate: 0.05, maintenanceGrowthRate: 0.04, sellingCostPercent: 0.06 };
const fakeResolver = {
  async resolveForTool(args) {
    resolverCalls.push(args);
    // The real resolver drops undefined request values before merging; an undefined must not overwrite a default.
    const defined = (input) => Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => value !== undefined));
    return { assumptions: { ...GLOBAL, ...defined(args.canonicalDefaults), ...defined(args.requestOverrides) }, assumptionSetId: null, preferenceProfileId: null, posture: {}, sharedSignalsUsed: [], savingsRealizationAnnual: null };
  },
};
const service = () => new SellHoldRentService(fakeResolver);
let costs; let property; let missing; let mortgage; let created;
const estimate = (view, input = {}) => service().estimate('p1', { years: 5, ephemeral: true, ...input }, 'u1', view);

test.beforeEach(() => {
  rows = []; costs = 12000; property = {}; missing = []; mortgage = null; created = [];
  resolverCalls = [];
  prismaModule.prisma = new Proxy({}, {
    get(_target, model) {
      if (model === 'then') return undefined;
      if (model === 'property') return { findUnique: async () => ({ id: 'p1', homeownerProfileId: 'h1', address: '1 Main St', city: 'Town', state: 'NJ', zipCode: '08000', propertySize: 2000, yearBuilt: 1990, lastAppraisedValue: 72_500_000, financingProfile: { purchasePriceCents: 30_000_000 } , ...property }) };
      if (model === 'sellHoldRentAnalysis') return { create: async ({ data }) => { created.push(data); } };
      return new Proxy({}, { get: () => async () => { throw new Error(`Unexpected prisma.${String(model)} access`); } });
    },
  });
  toolOverrides.listToolOverrides = async () => rows;
  canonicalFinance.getCanonicalMortgage = async () => mortgage;
  ownershipCostConsumerProjectionService.getProjection = async () => ({
    contractVersion: 'v1', lens: 'OPERATING_EXPENSE', snapshot: { id: 's1', definitionVersion: 'd', methodVersion: 'm', categoryDefinitionVersion: 'c' },
    forecast: { id: 'f1', methodVersion: 'm', calculationFingerprint: 'fp' }, currentAnnualDollars: costs, missingCosts: missing,
    forwardAnnualDollars: Array.from({ length: 10 }, (_, index) => ({ year: 2027 + index, base: costs, low: costs, high: costs })),
  });
});
test.after(() => {
  prismaModule.prisma = originals.prisma;
  toolOverrides.listToolOverrides = originals.list;
  canonicalFinance.getCanonicalMortgage = originals.mortgage;
  ownershipCostConsumerProjectionService.getProjection = originals.projection;
});

const { getSellHoldRent } = require('../../src/controllers/sellHoldRent.controller.ts');
const LIVING = [{ key: 'LIVING_ELSEWHERE_MONTHLY', value: 2500 }];
const PAGE_ONLY = /living|like for like|compared fairly/i;

test('the page keeps its earlier leader, figures and wording, whatever Ask knows about living elsewhere', async () => {
  for (const saved of [[], LIVING]) {
    rows = saved; costs = 90000;
    const sell = await estimate('WEBSITE_PAGE', { monthlyRentNow: 900 });
    assert.equal(sell.recommendation.winner, 'SELL');
    assert.equal(sell.recommendation.comparableNet.sell, -43500, 'selling only costs its selling costs');
    assert.match(sell.recommendation.rationale[0], /^Selling avoids projected ownership losses/);
    costs = 12000;
    const rent = await estimate('WEBSITE_PAGE', { monthlyRentNow: 5000 });
    assert.equal(rent.recommendation.winner, 'RENT');
    assert.equal(rent.scenarios.rent.net, rent.recommendation.comparableNet.rent);
    assert.match(rent.recommendation.rationale[0], /^Renting leads when/);
    assert.deepEqual(rent.drivers.slice(1, 4).map((driver) => driver.factor), ['Rental overhead friction', 'Selling costs friction', 'Debt unknown']);
    for (const dto of [sell, rent]) {
      assert.equal('ranked' in dto.recommendation, false);
      assert.doesNotMatch(JSON.stringify({ ...dto, input: null }), PAGE_ONLY);
    }
  }
});

test('Ask still names no leader until living elsewhere is known, and then counts it', async () => {
  const open = await estimate();
  assert.equal(open.recommendation.ranked, false);
  const page = await estimate('WEBSITE_PAGE');
  rows = LIVING;
  const known = await estimate('ASK');
  assert.equal(known.recommendation.ranked, true);
  assert.ok(known.scenarios.rent.livingElsewhereCost > 0);
  assert.ok(Math.abs(page.scenarios.rent.net - known.scenarios.rent.net - known.scenarios.rent.livingElsewhereCost) <= 1);
});

test('what the page saves is Ask’s comparison, so Ask and Home Actions never act on a leader that leaves living costs out', async () => {
  const shown = await service().estimate('p1', { years: 5 }, 'u1', 'WEBSITE_PAGE');
  assert.equal(shown.recommendation.winner, 'RENT');
  assert.equal(created.length, 1);
  assert.equal(created[0].ranked, false);
  assert.match(created[0].rationale[0], /can’t be compared fairly/);
});

test('the page’s route asks for the page’s view', async () => {
  const real = SellHoldRentService.prototype.estimateOutcome; let asked;
  SellHoldRentService.prototype.estimateOutcome = async (...args) => { asked = args; return { status: 'HOME_VALUE_REQUIRED' }; };
  const res = { status() { return this; }, json() { return this; } };
  try { await getSellHoldRent({ params: { propertyId: 'p1' }, query: { livingElsewhereMonthly: '2500' }, user: { userId: 'u1' } }, res); } finally { SellHoldRentService.prototype.estimateOutcome = real; }
  assert.equal(asked[3], 'WEBSITE_PAGE');
  assert.equal(asked[1].livingElsewhereMonthly, undefined);
});
