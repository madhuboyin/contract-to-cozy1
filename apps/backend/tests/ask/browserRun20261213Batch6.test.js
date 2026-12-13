// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §5): internal language shown to homeowners.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register/transpile-only');
const { financingFromView } = require('../../src/services/ask/handlers/financing.handler.ts');

const SRC = path.join(__dirname, '../../src/services');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

test('no Ask answer copy asks for an id or names an internal gate, threshold, rollout or legal transition', () => {
  const files = ['ask/handlers/miscHandlers.handler.ts', 'ask/handlers/recallReview.handler.ts', 'ask/handlers/claims.handler.ts', 'ask/handlers/documents.handler.ts',
    'ask/handlers/refinance.handler.ts', 'ask/handlers/coverage.handler.ts', 'coverageReviewRules.ts', 'ask/handlers/renovationAuthorityWrites.handler.ts',
    'ask/handlers/capitalPlanning.handler.ts', 'ask/support/renovationCaseOverview.ts', 'ask/handlers/permitTracker.handler.ts', 'ask/handlers/projectTracker.handler.ts',
    'ask/handlers/sellHoldRent.handler.ts', 'ask/support/capabilityDiscovery.ts'];
  // Comment lines may still name the internal concepts; everything else is code or copy.
  const literals = (source) => source.split('\n').filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).map((line) => line.replace(/\s\/\/ .*$/, '')).join('\n');
  for (const file of files) {
    const text = literals(read(file));
    for (const jargon of [/work-item id/i, /\bmatch id\b/i, /finding id/i, /promotion gate/i, /outside your rollout/i, /actionable threshold/i, /legal transition/i, /Record a determination/, /not a (?:controlling|permit|legal|coverage) determination/i, /support a determination/i]) {
      assert.doesNotMatch(text, jargon, `${file}: ${jargon}`);
    }
  }
});

test('equity is a whole percent, not "55.86%"', () => {
  const equity = { id: 'e', estimatedValueCents: 50000000, estimatedValueSource: 'APPRECIATION_TRACKER', equityCents: 27930000, equityPercent: '55.86', ltvPercent: '44.14', helocCapacityCents: 0, helocEligible: false, computedAt: new Date('2026-12-01T12:00:00Z') };
  const result = financingFromView({ profile: null, equity, scenarios: [], calc: null, amountDollars: null, isOwner: true, propertyId: 'p1' });
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /55\.86/);
  assert.match(text, /56% equity/);
});
