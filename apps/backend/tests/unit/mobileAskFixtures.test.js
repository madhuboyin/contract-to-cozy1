// The mobile app tests its decoder against real-shaped Ask responses (apps/mobile/src/__tests__/fixtures).
// This keeps those fixtures honest: each must pass the backend's own response schema, so a server change
// that alters what clients receive fails here instead of silently leaving the mobile tests stale.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { AskExecutionResponseSchema } = require('../../src/productFramework/ask/ask.contract');

const fixtures = require(path.join(__dirname, '../../../mobile/src/__tests__/fixtures/askResponses.json'));

// `newerServer` stands for a server newer than this schema: its FUTURE_BLOCK is a type the schema does not know,
// which is the point of it (the mobile build must announce it and still render the rest). Its other blocks are
// checked on their own, so the fixture cannot drift from the server shape either.
const NEWER_SERVER_TYPES = new Set(['FUTURE_BLOCK']);
for (const [name, fixture] of Object.entries(fixtures)) {
  if (name === 'newerServer') {
    test('mobile Ask fixture "newerServer" is valid apart from its newer block', () => {
      const unknown = fixture.blocks.filter((block) => NEWER_SERVER_TYPES.has(block.type));
      assert.equal(unknown.length, 1);
      const result = AskExecutionResponseSchema.safeParse({ ...fixture, blocks: fixture.blocks.filter((block) => !NEWER_SERVER_TYPES.has(block.type)) });
      assert.ok(result.success, result.success ? '' : JSON.stringify(result.error.issues.slice(0, 5)));
    });
    continue;
  }
  test(`mobile Ask fixture "${name}" is a valid server response`, () => {
    const result = AskExecutionResponseSchema.safeParse(fixture);
    assert.ok(result.success, result.success ? '' : JSON.stringify(result.error.issues.slice(0, 5)));
  });
}

// The mobile app checks that it can render every inline form in the capture catalog
// (apps/mobile/src/__tests__/captureForms.test.tsx). This keeps its copy of the catalog current: a new or
// changed capture definition fails here until the fixture is regenerated.
test('the mobile copy of the capture catalog matches the live catalog', () => {
  const { CONTEXT_CAPTURE_DEFINITIONS } = require('../../src/modules/propertyContext/catalog/captureRegistry');
  const copy = require(path.join(__dirname, '../../../mobile/src/__tests__/fixtures/captureCatalog.json'));
  const live = [...CONTEXT_CAPTURE_DEFINITIONS]
    .sort((a, b) => (a.captureKey < b.captureKey ? -1 : 1))
    .map((d) => ({ captureKey: d.captureKey, title: d.title, question: d.question, helpText: d.helpText ?? null, allowNotSure: d.allowNotSure, sensitivity: d.sensitivity, inputSchema: d.inputSchema }));
  // Some questions accept a year up to this one (or a little past it), so the copy, made in 2026, is read as if it were made this year.
  const since = new Date().getFullYear() - 2026;
  const thisYear = JSON.parse(JSON.stringify(copy), (key, value) => (key === 'max' && value >= 2026 && value <= 2036 ? value + since : value));
  assert.deepEqual(thisYear, JSON.parse(JSON.stringify(live)));
});

// Phase 2 §C: the mobile coverage manifest must match the operation registry and the mobile build's renderers.
// A new operation, a changed allowedBlockTypes or a newly rendered block fails here until the manifest is
// regenerated (npx ts-node --transpile-only scripts/mobile-op-coverage.ts), which keeps hand-entered verification.
test('the mobile Ask coverage manifest is current', () => {
  const { buildMobileOpCoverage, readManifest } = require('../../scripts/mobile-op-coverage');
  const current = readManifest();
  assert.ok(current, 'apps/mobile/docs/mobile-op-coverage.json is missing');
  assert.deepEqual(current, buildMobileOpCoverage(current));
  const { operations, rendererReady, usable, usablePercent } = current.summary;
  console.log(`mobile Ask coverage: ${operations} operations, ${rendererReady} renderer-ready, ${usable} verified on both platforms (${usablePercent}%)`);
});

// The app adds the commas to an amount only when it knows the field is in dollars, so it is tested on the forms the server really sends.
test('the mobile copy of the expense and recurring bill forms matches the live forms', () => {
  const { formCapture } = require('../../src/services/ask/handlers/expenseCommands.handler');
  const { planCapture } = require('../../src/services/ask/handlers/savingsRecurringSetup.handler');
  const live = { expense: formCapture('ADD', 'v1', { rooms: [], items: [], records: [] }), recurring: planCapture('ELECTRICITY_GAS', 'v1', {}) };
  assert.deepEqual(require(path.join(__dirname, '../../../mobile/src/__tests__/fixtures/moneyForms.json')), JSON.parse(JSON.stringify(live)));
});

// The project form reopened to change something, and the HOA form (app dates and paired answers, FRD 1.693).
const PROJECT = { name: 'Deck', projectType: 'DECK_PATIO', fulfillmentMode: 'DIY', contractAmountDollars: 1250.5, startDate: '2026-12-31', expectedEndDate: null, permitApplicability: 'UNKNOWN', hoaApplicability: 'UNKNOWN', initialMilestoneName: 'Order lumber', initialMilestoneDate: '2027-01-05', contractDocumentIds: [] };
test('the mobile project and HOA form fixtures are what the server sends', () => {
  const { projectCaptureRequest } = require('../../src/services/ask/handlers/projectTracker.handler');
  const { formCapture } = require('../../src/services/ask/handlers/hoaComplianceCommands.handler');
  const live = { project: projectCaptureRequest('v1', PROJECT), projectNew: projectCaptureRequest('v1'), hoa: formCapture('ASSOCIATION', 'v1', {}) };
  assert.deepEqual(require(path.join(__dirname, '../../../mobile/src/__tests__/fixtures/planForms.json')), JSON.parse(JSON.stringify(live)));
});
