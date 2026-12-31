const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { ownershipCostLines } = require('../../src/services/ask/handlers/savingsOwnership.handler.ts');
const { plainCounts } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

const input = { monthly: '$154', annual: '$1,850', annualCents: 185000, confirmedCents: 185000, estimatedCents: 0, included: ['Insurance'], missing: ['Property tax', 'HOA', 'Utilities'], cash: false };

test('a total that is only one cost says so, and names what is left out', () => {
  const { headline, supportLine } = ownershipCostLines(input);
  assert.equal(headline, 'Insurance is about $154 per month. 3 other costs aren’t recorded yet');
  assert.equal(supportLine, 'That’s $1,850 a year in running costs, from confirmed records. Not counted: property tax, HOA and utilities.');
});

test('several, complete and empty totals read plainly', () => {
  assert.equal(ownershipCostLines({ ...input, included: ['Insurance', 'HOA'], missing: ['Utilities'] }).headline, 'The 2 costs you’ve recorded are about $154 per month. 1 more isn’t recorded yet');
  assert.equal(ownershipCostLines({ ...input, missing: [] }).headline, 'Your home costs about $154 per month');
  assert.match(ownershipCostLines({ ...input, included: [] }).headline, /^No costs are recorded/);
});

test('a long list of missing costs still fits the contract', () => {
  const missing = Array.from({ length: 12 }, (_, i) => `A rather long cost name ${i}`);
  const lines = ownershipCostLines({ ...input, missing });
  assert.ok(lines.supportLine.length <= 240 && lines.headline.length <= 200);
  assert.match(lines.supportLine, /12 costs are not counted/);
});

test('an analysis saved with "(s)" is shown with real plurals', () => {
  assert.equal(plainCounts('Estimated age 1 year(s) against default lifespan 12 year(s).'), 'Estimated age 1 year against default lifespan 12 years.');
  assert.equal(plainCounts('0 repair event(s) in the last 30 months.'), '0 repair events in the last 30 months.');
});
