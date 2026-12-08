const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Browser run of the prompt library (2026-12-07): typed prompts the library expects to reach a named operation, which went to guidance, inventory or discovery.
const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const CASES = [
  ['Find a project I can start', 'DIY_TEMPLATE_BROWSE'],
  ['Show findings from my inspection reports.', 'INSPECTION_REPORT_FINDINGS'],
  ['Compare my inspection reports.', 'INSPECTION_REPORT_COMPARE'],
  ['Monitor refinance rates for this home.', 'REFINANCE_RATE_MONITOR'],
  ['Set a funding goal for replacing my furnace.', 'CAPITAL_ITEM_FUNDING_GOAL'],
  ['Show the reserve allocation for my furnace.', 'ITEM_RESERVE_ALLOCATION'],
  // neighbours that must keep their own answer
  ['Show my inspection reports.', 'INSPECTION_REPORTS'],
  ['Show my open inspection findings.', 'INSPECTION_FINDINGS'],
  ['Is my renovation ready to start?', 'RENOVATION_PERMIT_READINESS'],
  ['Show my DIY projects.', 'DIY_PROJECTS'],
];

test('library prompts reach their named operation', () => {
  for (const [message, operationId] of CASES) assert.equal(resolveAskOperation(message).operationId, operationId, message);
});

test('the typed DIY starter is claimed by the cascade, not sent to "which did you mean?"', () => {
  const decision = resolveAskRoutingCascade('Find a project I can start', { propertyId: 'p1' });
  assert.equal(decision.operation.operationId, 'DIY_TEMPLATE_BROWSE');
  assert.equal(decision.requiresClarification, false);
});
