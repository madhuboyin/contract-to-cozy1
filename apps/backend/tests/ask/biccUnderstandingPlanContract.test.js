const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { validateRequestPlan, REQUESTED_ANSWER_MODE_HINTS } = require('../../src/services/ask/modelRouting/requestPlan.ts');
const { deriveAnswerMode } = require('../../src/services/ask/support/answerModes.ts');

const plan = (patch = {}) => ({ facets: [{
  span: 'show my maintenance tasks',
  target: { kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' },
  entity: 'home', dependsOn: [], confidence: 0.91,
  requestedAnswerModeHint: 'RECOMMENDATION',
  clarificationNeeds: [{ slotId: 'status', question: 'Which task status?', options: ['Open', 'Completed'] }],
  ...patch,
}] });

test('UND-002 validates and retains every bounded typed-plan dimension', () => {
  const result = validateRequestPlan(plan(), { message: 'show my maintenance tasks', eligibleOperationIds: new Set(['INVENTORY_LOOKUP']) });
  assert.equal(result.accepted.length, 1);
  const facet = result.accepted[0];
  assert.deepEqual(facet.target, { kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' });
  assert.equal(facet.entity, 'home');
  assert.deepEqual(facet.dependsOn, []);
  assert.equal(facet.confidence, 0.91);
  assert.equal(facet.requestedAnswerModeHint, 'RECOMMENDATION');
  assert.deepEqual(facet.clarificationNeeds, [{ slotId: 'status', question: 'Which task status?', options: ['Open', 'Completed'] }]);
  assert.ok(REQUESTED_ANSWER_MODE_HINTS.includes(facet.requestedAnswerModeHint));
});

test('UND-002 rejects unbounded hints, clarification payloads and unknown fields', () => {
  assert.equal(validateRequestPlan(plan({ requestedAnswerModeHint: 'MODEL_SAYS_FACT' }), { message: 'show my maintenance tasks' }).accepted.length, 0);
  assert.equal(validateRequestPlan(plan({ clarificationNeeds: [{ slotId: 'x', question: 'q', options: Array(9).fill('x') }] }), { message: 'show my maintenance tasks' }).accepted.length, 0);
  assert.equal(validateRequestPlan(plan({ authoritativeAnswerMode: 'RECOMMENDATION' }), { message: 'show my maintenance tasks' }).accepted.length, 0);
});

test('UND-002 answer-mode hints are never authoritative', () => {
  assert.equal(plan().facets[0].requestedAnswerModeHint, 'RECOMMENDATION');
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'INVENTORY_LOOKUP', hasProperty: true }), 'HOME_RECORD');
});
