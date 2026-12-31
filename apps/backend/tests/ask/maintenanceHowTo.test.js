const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { maintenanceHowTo } = require('../../src/services/ask/support/maintenanceHowTo.ts');
const { ASK_GENERAL_GUIDANCE_CATALOG } = require('../../src/services/ask/askGeneralGuidanceCatalog.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');

const topicOf = (title) => {
  const howTo = maintenanceHowTo(title);
  if (!howTo) return null;
  return ASK_GENERAL_GUIDANCE_CATALOG.find((entry) => entry.governance.boundary === howTo.boundary && entry.steps[0].body === howTo.steps[0].body)?.id;
};

test('a plainly routine job gets its own topic, in the catalog\'s words', () => {
  for (const [title, id] of [
    ['Gutter cleaning (leaves)', 'gutter-inspection-frequency'], ['Clear gutters, downspouts and yard drains of debris', 'gutter-inspection-frequency'],
    ['Replace furnace filters monthly', 'hvac-filter-frequency'], ['Replace HVAC Air Filter', 'hvac-filter-frequency'], ['Clean A/C filter', 'hvac-filter-frequency'],
    ['Test smoke/CO detectors, replace batteries', 'smoke-co-alarm-care'], ['Flush Water Heater Sediment', 'water-heater-maintenance'],
    ['Roof inspection for winter damage', 'roof-observation'], ['Test Sump Pump Operation', 'sump-pump-check'], ['Test GFCI outlets', 'electrical-breaker-safety'],
    ['Shut Off & Drain Outdoor Hose Bibs', 'winter-pipe-freeze-prevention'], ['Clear Dryer Vent of Lint Buildup', 'dryer-vent-fire-prevention'],
    ['Vacuum Refrigerator Condenser Coils', 'refrigerator-coil-maintenance'],
  ]) assert.equal(topicOf(title), id, title);
});

test('repairs, professional jobs, two jobs in one and look-alikes get nothing', () => {
  for (const title of [
    null, '', 'Water heater', 'Repair gutters', 'Install gutter guards', 'Replace water heater', 'Replace smoke detectors', 'Check leaking water heater', 'Schedule professional dryer vent cleaning',
    'Hire a pro to clean gutters', 'Clean gutters and test smoke detectors', 'Replace refrigerator water filter', 'Replace car air filter', 'Clean range hood filter', 'Flush tankless water heater',
    'Remove ice dams from roof', 'Check roof for snow load', 'Inspect outdoor faucets and hoses', 'Drain outdoor faucets and sprinkler system', 'Winterize sprinkler system (blow out lines)',
    'Furnace inspection and tune-up', 'Check grounding of outdoor electrical outlets', 'Inspect insulation in attic and basement', 'Clean dryer drum', 'Thaw frozen pipes',
  ]) assert.equal(maintenanceHowTo(title), null, String(title));
});

test('every topic it can give fits the contract and carries its limit', () => {
  for (const entry of ASK_GENERAL_GUIDANCE_CATALOG) for (const step of entry.steps) assert.match(step.label, /^\d+\. \S/);
  for (const title of ['Clean gutters', 'Replace HVAC filter', 'Test smoke detectors', 'Flush water heater', 'Inspect roof', 'Test sump pump', 'Test GFCI outlets', 'Monitor for frozen pipes', 'Clean dryer vent', 'Clean fridge coils']) {
    const howTo = maintenanceHowTo(title);
    assert.ok(howTo.boundary, title);
    assert.doesNotMatch(howTo.steps[0].label, /^\d/);
    AskPresentationBlockSchema.parse({ type: 'GROUPED_LIST', id: 'x', title: 'x', sections: [{ id: 's', title: 's', count: 1, items: [{ id: 't', title, meta: [], howTo }] }] });
  }
});
