// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §4): one source of truth across answers.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { expectedLifeYears, lifecycleStartDate, lifecycleStage, readItemLifecycle } = require('../../src/services/itemLifecycle.ts');
const { deriveHomeItemStatus } = require('../../src/services/homeStatusBoard.service.ts');

const NOW = new Date('2026-12-13T12:00:00Z');
const yearsAgo = (years) => new Date(NOW.getTime() - years * 365.25 * 86_400_000);

test('appliance condition: one age (purchase date, the canonical lifecycle date) and one expected life', () => {
  assert.equal(lifecycleStartDate({ installedOn: yearsAgo(3), purchasedOn: yearsAgo(9) }).getTime(), yearsAgo(9).getTime());
  assert.equal(expectedLifeYears({ name: 'Kitchen Refrigerator', category: 'APPLIANCE' }), 13);
  assert.equal(expectedLifeYears({ name: 'x', assetType: 'OVEN_RANGE', category: 'APPLIANCE' }), 15);
  assert.equal(expectedLifeYears({ name: 'Over-range microwave', category: 'APPLIANCE' }), 9, 'microwave before range');
  assert.equal(expectedLifeYears({ name: 'Water Heater', category: 'PLUMBING' }), 10);
  assert.equal(expectedLifeYears({ name: 'Thing', category: 'APPLIANCE' }), 11);
  assert.equal(lifecycleStage(9, 10), 'NEARING_END');
  assert.equal(lifecycleStage(10, 10), 'PAST_EXPECTED_LIFE');
  assert.equal(lifecycleStage(5, 10), 'GOOD');
  assert.equal(readItemLifecycle({ name: 'Dishwasher' }, NOW), null, 'no date, no stage');
});

test('appliance condition: the Status Board stage matches the shared stage for the same dishwasher', () => {
  const base = { inventoryItem: { name: 'Dishwasher' }, assetType: null, inventoryCategory: 'APPLIANCE', now: NOW, allWarranties: [], maintenanceTasks: [], twinEvidence: undefined };
  assert.equal(deriveHomeItemStatus({ ...base, installDate: yearsAgo(11) }).condition, 'ACTION_NEEDED');
  assert.equal(deriveHomeItemStatus({ ...base, installDate: yearsAgo(8.5) }).condition, 'MONITOR');
  assert.equal(deriveHomeItemStatus({ ...base, installDate: yearsAgo(4) }).condition, 'GOOD');
  assert.equal(readItemLifecycle({ name: 'Dishwasher', purchasedOn: yearsAgo(11) }, NOW).stage, 'PAST_EXPECTED_LIFE');
  assert.equal(readItemLifecycle({ name: 'Dishwasher', purchasedOn: yearsAgo(8.5) }, NOW).stage, 'NEARING_END');
});

test('appliance condition: repair-or-replace says "Replace now" only past the expected life, matching the Status Board', async () => {
  const { prisma } = require('../../src/lib/prisma.ts');
  const { ReplaceRepairService } = require('../../src/services/replaceRepairAnalysis.service.ts');
  const { analyticsEmitter } = require('../../src/services/analytics');
  analyticsEmitter.outcomeGenerated = () => {};
  const verdictAt = async (years, name = 'Dishwasher') => {
    prisma.property = { findFirst: async () => ({ id: 'p1', homeownerProfileId: 'hp', riskReport: { riskScore: 40 } }) };
    prisma.inventoryItem = { findFirst: async () => ({ id: 'i1', propertyId: 'p1', roomId: null, name, category: 'APPLIANCE', assetType: null, condition: 'FAIR', installedOn: null, purchasedOn: new Date(Date.now() - years * 365.25 * 86_400_000), lastServicedOn: null, purchaseCostCents: null, replacementCostCents: null }) };
    prisma.homeEvent = { findMany: async () => [] };
    prisma.quoteComparisonWorkspace = { findFirst: async () => null };
    return (await new ReplaceRepairService().runItemAnalysis('p1', 'i1', 'u1', undefined, null, { preview: true })).verdict;
  };
  assert.equal(await verdictAt(9), 'REPLACE_SOON', '90% of a 10-year life: the board says monitor, so not "Replace now"');
  assert.equal(await verdictAt(11), 'REPLACE_NOW', 'past its expected life');
  assert.equal(await verdictAt(3), 'REPAIR_AND_MONITOR');
});

test('microwave and oven no longer share identical modeled repair numbers', async () => {
  const { prisma } = require('../../src/lib/prisma.ts');
  const { ReplaceRepairService } = require('../../src/services/replaceRepairAnalysis.service.ts');
  const run = async (name) => {
    prisma.inventoryItem = { findFirst: async () => ({ id: 'i1', propertyId: 'p1', roomId: null, name, category: 'APPLIANCE', assetType: null, condition: 'GOOD', installedOn: null, purchasedOn: new Date(Date.now() - 5 * 365.25 * 86_400_000), lastServicedOn: null, purchaseCostCents: null, replacementCostCents: null }) };
    return new ReplaceRepairService().runItemAnalysis('p1', 'i1', 'u1', undefined, null, { preview: true });
  };
  const microwave = await run('Microwave'); const oven = await run('Oven Range');
  assert.notEqual(microwave.estimatedNextRepairCostCents, oven.estimatedNextRepairCostCents);
});

test('open counts: the work-items headline counts work that needs action and names suggestions and verification separately', () => {
  const { homeWorkItemsFromRows } = require('../../src/services/ask/handlers/homeWorkItems.handler.ts');
  const row = (id, state) => ({ id, title: `Item ${id}`, state, obligationType: 'MAINTENANCE', safetyTier: 'STANDARD', dueAt: null, dueWindowEnd: null, snoozedUntil: null });
  const rows = [row('a', 'ACCEPTED'), row('b', 'SCHEDULED'), row('c', 'CANDIDATE'), row('d', 'CANDIDATE'), row('e', 'CANDIDATE'), row('f', 'REPORTED_COMPLETE')];
  const summary = homeWorkItemsFromRows(rows, false, NOW, true).blocks.find((b) => b.id === 'home-work-items-summary');
  assert.equal(summary.title, '2 work items need action');
  assert.match(summary.body, /^1 is waiting for verification and 3 are suggestions you haven’t accepted\./);
});

test('export status: an expired export is not told to "ask again in a moment"', () => {
  const { homeRecordExportStatusFromRows } = require('../../src/services/ask/handlers/homeRecordExport.handler.ts');
  const row = { id: 'x1', status: 'READY', requestedAt: new Date('2026-09-04T12:00:00Z'), expiresAt: new Date('2026-09-11T12:00:00Z'), sections: [], errorMessage: null };
  const summary = homeRecordExportStatusFromRows([row], NOW).blocks[0];
  assert.match(summary.headline, /expired/);
  assert.doesNotMatch(summary.supportLine, /in a moment/);
  assert.match(summary.supportLine, /export your home record again/);
});

test('coverage review: an unsupported review says which details are missing, without "determination"', () => {
  const { coverageReviewFromView } = require('../../src/services/ask/handlers/coverageReview.handler.ts');
  const review = { overallState: 'INSUFFICIENT', scopeStatus: 'UNSUPPORTED', generatedAt: NOW, policyTerm: { insurancePolicy: { carrierName: 'Acme', policyNumber: 'P1' }, sourceDocument: null }, questions: [] };
  const summary = coverageReviewFromView({ review, isCurrent: true }, true, 'p1').blocks[0];
  assert.equal(summary.title, 'Your policy is on file, but its key details aren’t confirmed yet');
  assert.match(summary.body, /deductible, the policy form, the dwelling limit and the liability limit/);
  assert.doesNotMatch(summary.body, /determination/);
});
