// Browser run 2026-12-14 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-14_ROOMS_INVENTORY.md): rooms and inventory defects found on prod.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { repairReplaceQueryNoun, isGenericRepairReplaceNoun } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

test('CD-07: "repair or replace my appliance" is the generic noun, not "or appliance"', () => {
  assert.equal(repairReplaceQueryNoun('Should I repair or replace my appliance?'), 'appliance');
  assert.equal(isGenericRepairReplaceNoun(repairReplaceQueryNoun('Should I repair or replace my appliance?')), true);
  assert.equal(repairReplaceQueryNoun('Should I fix or replace the dehumidifier?'), 'dehumidifier');
  assert.equal(isGenericRepairReplaceNoun(repairReplaceQueryNoun('Should I repair or replace my dishwasher?')), false);
});
