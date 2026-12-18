const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { inventoryCalmCopy, inventoryMissingCorrectionActions } = require('../../src/services/ask/handlers/inventory.handler.ts');

// ASK_COZY_INLINE_WORKSPACE_FRD IW-CALM-001, Inventory adoption (ACUI I-1, v1.121).
const counts = (overrides = {}) => ({ matchCount: 0, shownCount: 0, missingCount: 0, lifecycleCount: 0, incompleteFocus: false, lifecycleFocus: false, ...overrides });

test('a plain list states how many items are recorded and how many are missing details', () => {
  assert.equal(inventoryCalmCopy(counts({ matchCount: 12, shownCount: 12, missingCount: 5 })).headline, '12 items recorded, 5 with missing details.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 1, shownCount: 1, missingCount: 1 })).headline, '1 item recorded, 1 with missing details.');
});

test('missing-detail continuation offers one entry into the full multi-field editor', () => {
  const actions = inventoryMissingCorrectionActions({
    brand: null, manufacturer: null, model: 'XR-1', modelNumber: null,
    serialNo: null, serialNumber: null, purchasedOn: null,
    warrantyId: 'warranty-1', insurancePolicyId: null, coverageEvidenceStatus: 'UNKNOWN',
  }, true);
  assert.deepEqual(actions.map(({ id, label }) => ({ id, label })), [
    { id: 'complete-missing-details', label: 'Add missing details' },
  ]);
  assert.deepEqual(actions[0], {
    id: 'complete-missing-details', label: 'Add missing details',
    message: 'Complete the missing details for this inventory item.',
    style: 'PRIMARY', interactionType: 'MUTATE_RECORD', operationId: 'INVENTORY_ITEM_CORRECT',
  });
  assert.equal(inventoryMissingCorrectionActions({}, false), undefined);
});

test('missing coverage routes to the governed item-scoped review, while evidence-only gaps never open an empty completion form', () => {
  const coverageOnly = inventoryMissingCorrectionActions({
    brand: 'Rheem', manufacturer: null, model: 'XE50', modelNumber: null,
    serialNo: 'SN-1', serialNumber: null, purchasedOn: new Date('2024-01-01'),
    warrantyId: null, insurancePolicyId: null, coverageEvidenceStatus: 'UNKNOWN',
  }, true);
  assert.deepEqual(coverageOnly.map(({ id, label, operationId }) => ({ id, label, operationId })), [{
    id: 'review-coverage-information', label: 'Review coverage information', operationId: 'COVERAGE_GAPS',
  }]);
  assert.equal(coverageOnly.some((action) => action.id === 'complete-missing-details'), false);
});

test('"none missing" is scoped to the details Ask checks, never a claim that the records are complete', () => {
  assert.equal(inventoryCalmCopy(counts({ matchCount: 3, shownCount: 3 })).headline, '3 items recorded, none missing the details Ask checks.');
});

test('the incomplete and lifecycle focuses lead with what was asked', () => {
  assert.equal(inventoryCalmCopy(counts({ matchCount: 4, shownCount: 4, missingCount: 4, incompleteFocus: true })).headline, '4 items are missing details.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 1, shownCount: 1, missingCount: 1, incompleteFocus: true })).headline, '1 item is missing details.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 2, shownCount: 2, lifecycleCount: 2, lifecycleFocus: true })).headline, '2 items have a recorded end-of-life date in the next three years.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 1, shownCount: 1, lifecycleCount: 1, lifecycleFocus: true })).headline, '1 item has a recorded end-of-life date in the next three years.');
});

test('a category-scoped incomplete headline reads naturally (browser run 2026-12-17: "6 Appliances items")', () => {
  assert.equal(inventoryCalmCopy(counts({ matchCount: 6, shownCount: 6, missingCount: 6, incompleteFocus: true, categoryLabel: 'Appliances' })).headline, '6 appliances are missing details.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 2, shownCount: 2, missingCount: 2, incompleteFocus: true, categoryLabel: 'HVAC' })).headline, '2 HVAC items are missing details.');
});

test('chips come from the same counts, and only a non-zero problem count is a caution', () => {
  const chips = inventoryCalmCopy(counts({ matchCount: 6, shownCount: 6, missingCount: 2, lifecycleCount: 0 })).chips;
  assert.deepEqual(chips, [
    { label: '6 items', tone: 'DEFAULT' },
    { label: '2 items need details', tone: 'CAUTION' },
    { label: '0 near end of life', tone: 'DEFAULT' },
  ]);
});

test('a truncated result says how many are shown; a complete one adds no support line', () => {
  assert.equal(inventoryCalmCopy(counts({ matchCount: 30, shownCount: 12, missingCount: 1 })).supportLine, 'Showing the first 12. Open an item to see everything recorded about it.');
  assert.equal(inventoryCalmCopy(counts({ matchCount: 3, shownCount: 3 })).supportLine, undefined);
  for (const value of [inventoryCalmCopy(counts({ matchCount: 30, shownCount: 12 })), inventoryCalmCopy(counts({ matchCount: 3, shownCount: 3 }))]) {
    assert.ok(value.headline.length <= 200 && (value.supportLine ?? '').length <= 240);
  }
});
