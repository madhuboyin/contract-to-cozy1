const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { routingClarificationResult } = require('../../src/services/ask/execution/createAskExecution.ts');

test('UND-006 asks one focused question whose options name the real distinction', () => {
  const decision = resolveAskRoutingCascade('How can I increase my home value?');
  assert.equal(decision.stage, 'CLARIFICATION');
  assert.equal(decision.requiresClarification, true);
  assert.deepEqual(decision.candidates.map((candidate) => candidate.operationId), ['SELLER_PREP_CHECKLIST', 'HOME_UPGRADE_SCENARIOS']);
  assert.ok(decision.candidates.every((candidate) => candidate.reasonCodes.includes('HOME_VALUE_GROWTH_AMBIGUOUS')));
  const result = routingClarificationResult(decision, 'ASK_ROUTING_AMBIGUOUS', 'How can I increase my home value?');
  assert.equal(result.status, 'NEEDS_CLARIFICATION');
  assert.equal(result.clarification.options.length, 2);
  assert.deepEqual(result.clarification.options.map((option) => option.operationId), ['SELLER_PREP_CHECKLIST', 'HOME_UPGRADE_SCENARIOS']);
  assert.notEqual(result.clarification.options[0].label, result.clarification.options[1].label);
});

test('UND-006 never presents a one-option clarification as a choice', () => {
  const decision = resolveAskRoutingCascade('How can I increase my home value?', { eligibleOperationIds: new Set(['SELLER_PREP_CHECKLIST']) });
  const result = routingClarificationResult(decision, 'ASK_ROUTING_AMBIGUOUS', 'How can I increase my home value?');
  assert.notEqual(result.clarification?.options?.length, 1);
});
