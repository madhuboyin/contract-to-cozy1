// Phone review 2026-12-30: one appliance, one age and one replacement figure, whichever question is asked; and a home with no recorded timezone is not dated in UTC.
const test = require('node:test'); const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const prismaModule = require('../../src/lib/prisma.ts');
const inventory = require('../../src/services/propertyApplianceInventory.service.ts');
const context = require('../../src/services/protection/context.ts');
const { ApplianceOracleService } = require('../../src/services/applianceOracle.service.ts');
const { ReplaceRepairService } = require('../../src/services/replaceRepairAnalysis.service.ts');
const { estimatedReplacementCostCents, itemCostDefaults } = require('../../src/services/itemCostEstimate.ts');
const { stateTimezone, enterAskPropertyTimezoneContext } = require('../../src/services/ask/support/propertyContext.ts');
const { humanDate } = require('../../src/services/ask/askFormatting.ts');

const originals = { prisma: prismaModule.prisma, list: inventory.listPropertyApplianceInventory, context: context.getProtectionContextDecisions };
test.afterEach(() => { prismaModule.prisma = originals.prisma; inventory.listPropertyApplianceInventory = originals.list; context.getProtectionContextDecisions = originals.context; });

/** 12.6 years ago: whole years completed say 12, rounding said 13. */
const bought = new Date(Date.now() - 12.6 * 365.25 * 86_400_000);
function install(item, saved = []) {
  const row = { id: 'i1', propertyId: 'p1', roomId: null, name: 'Laundry pair', assetType: 'WASHER_DRYER', category: 'APPLIANCE', condition: 'GOOD', installedOn: null, purchasedOn: bought, lastServicedOn: null, purchaseCostCents: null, replacementCostCents: null, ...item };
  prismaModule.prisma = {
    property: { findFirst: async () => ({ id: 'p1', homeownerProfileId: 'h1', address: '1 Main St', homeownerProfile: {}, riskReport: null }) },
    inventoryItem: { findFirst: async () => row, findMany: async () => [row] },
    homeEvent: { findMany: async () => [] }, replaceRepairAnalysis: { findMany: async () => saved },
  };
  inventory.listPropertyApplianceInventory = async () => [{ id: 'i1', propertyId: 'p1', assetType: 'WASHER_DRYER', installationYear: bought.getUTCFullYear(), purchasedOn: bought }];
  context.getProtectionContextDecisions = async () => ({ contextVersion: 'v1', decisions: { applianceOracle: {} } });
}
async function both(item) {
  install(item);
  const risk = (await new ApplianceOracleService().generateOracleReport('p1', 'u1', { includeRecommendations: false })).predictions[0];
  const repair = await new ReplaceRepairService().runItemAnalysis('p1', 'i1', 'u1', undefined, 'v1', { preview: true });
  return { risk, repair };
}

test('failure risk and repair or replace give one age and one replacement figure', async () => {
  for (const [item, dollars] of [[{}, 1450], [{ replacementCostCents: 210000 }, 2100], [{ purchaseCostCents: 200000 }, 2300], [{ purchaseCostCents: 10000 }, 1450]]) {
    const { risk, repair } = await both(item);
    assert.deepEqual([risk.currentAge, repair.ageYears], [12, 12]);
    assert.deepEqual([risk.replacementCost, repair.estimatedReplacementCostCents / 100], [dollars, dollars], JSON.stringify(item));
  }
});

test('a saved analysis with a rounded-up or outdated age is worked out again for Ask, unless the homeowner gave their own numbers', async () => {
  const saved = (ageYears, overridesUsed = {}) => [{ id: 'a', propertyId: 'p1', inventoryItemId: 'i1', ageYears, inputsSnapshot: { overridesUsed }, computedAt: new Date(), createdAt: new Date(), nextSteps: [], decisionTrace: [] }];
  const exists = async (rows, options) => { install({}, rows); return (await new ReplaceRepairService().getLatestForItem('p1', 'i1', 'u1', options)).exists; };
  assert.equal(await exists(saved(13), { ageCurrent: true }), false);
  assert.equal(await exists(saved(12), { ageCurrent: true }), true);
  assert.equal(await exists(saved(13, { estimatedNextRepairCostCents: 5000 }), { ageCurrent: true }), true);
  assert.equal(await exists(saved(13)), true, 'the website keeps reading the saved result');
});

test('asset types and names read the same table', () => {
  assert.equal(itemCostDefaults('APPLIANCE', 'OVEN_RANGE').typicalReplacementCostCents, itemCostDefaults('APPLIANCE', 'Kitchen range').typicalReplacementCostCents);
  assert.equal(estimatedReplacementCostCents({ category: 'APPLIANCE', name: 'Garbage disposal' }), 40000);
});

test('a home with no timezone is dated where its state is, so an evening upload is not the next day', async () => {
  assert.deepEqual(['nj', ' TX ', 'AZ', 'PR', null].map(stateTimezone), ['America/New_York', 'America/Chicago', 'America/Phoenix', null, null]);
  const evening = new Date('2026-12-15T01:30:00Z');
  const dated = async (property) => { prismaModule.prisma = { property: { findUnique: async () => property } }; await enterAskPropertyTimezoneContext('p1'); return humanDate(evening); };
  assert.equal(await dated({ timezone: null, state: 'NJ' }), 'Dec 14, 2026');
  assert.equal(await dated({ timezone: 'Asia/Tokyo', state: 'NJ' }), 'Dec 15, 2026');
});
