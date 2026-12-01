const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const {
  enforceUnavailableAnswerContract,
  unavailableReasonCategory,
} = require('../../src/services/ask/support/unavailableAnswerContract.ts');
const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');

const result = (over = {}) => ({
  status: 'UNAVAILABLE', reasonCode: 'MARKET_RATE_UNAVAILABLE', suggestions: ['Try something unrelated'],
  blocks: [{ type: 'SUMMARY', id: 'x', title: 'Benchmark unavailable', body: 'Try again after a dated benchmark is available.', tone: 'CAUTION', actions: [{ id: 'unsafe', label: 'Do something else', interactionType: 'START_WORKFLOW', message: 'x', operationId: 'PROPERTY_SUMMARY', style: 'SECONDARY' }] }],
  ...over,
});

test('ANS-008 classifies each permitted unavailable reason family', () => {
  assert.equal(unavailableReasonCategory('DATA_POINT_NOT_RECORDED'), 'MISSING_DATA');
  assert.equal(unavailableReasonCategory('ASK_ENTITY_AMBIGUOUS'), 'AMBIGUITY');
  assert.equal(unavailableReasonCategory('ASK_PERMISSION_REQUIRED'), 'AUTHORIZATION');
  assert.equal(unavailableReasonCategory('CAPABILITY_REQUIRES_WORKFLOW_CONTEXT'), 'UNSUPPORTED_SCOPE');
  assert.equal(unavailableReasonCategory('MARKET_RATE_SOURCE_UNAVAILABLE'), 'SOURCE_UNAVAILABLE');
  assert.equal(unavailableReasonCategory('ASK_PROVIDER_UNAVAILABLE'), 'SOURCE_UNAVAILABLE');
  assert.equal(unavailableReasonCategory('ASK_TIMEOUT'), 'TEMPORARY_FAILURE');
});

test('an unavailable result persists a typed reason and cannot keep handler-embedded actions', () => {
  const governed = enforceUnavailableAnswerContract(result());
  assert.deepEqual(governed.parameters.unavailableReason, { category: 'TEMPORARY_FAILURE', originalReasonCodeRecognized: true });
  assert.deepEqual(governed.blocks[0].actions, []);
  assert.equal(governed.reasonCode, 'MARKET_RATE_UNAVAILABLE');
});

test('a missing or unclassified reason fails closed instead of persisting an unexplained unavailable result', () => {
  for (const reasonCode of [undefined, '', 'SOMETHING_ODD']) {
    const governed = enforceUnavailableAnswerContract(result({ reasonCode }));
    assert.equal(governed.reasonCode, 'ASK_UNAVAILABLE_REASON_UNSPECIFIED');
    assert.deepEqual(governed.parameters.unavailableReason, { category: 'TEMPORARY_FAILURE', originalReasonCodeRecognized: false });
  }
});

test('the shared persistence finalizer applies the contract and exposes recovery-only mode', async () => {
  const finalized = await finalizeSuggestedNextActionsWithReport({ result: result({ reasonCode: 'ASK_PERMISSION_REQUIRED' }), executionId: 'e', userId: 'u', sessionId: 's', propertyId: null, operationId: null, message: 'question' }, { producers: [], nowMs: (() => { let n = 0; return () => ++n; })() });
  assert.equal(finalized.report.mode, 'SAFE_RECOVERY_ONLY');
  assert.equal(finalized.result.parameters.unavailableReason.category, 'AUTHORIZATION');
  assert.deepEqual(finalized.result.suggestedNextActions, []);
  assert.deepEqual(finalized.result.blocks[0].actions, []);
});

test('non-unavailable results are unchanged', () => {
  const answered = { ...result(), status: 'ANSWERED' };
  assert.equal(enforceUnavailableAnswerContract(answered), answered);
});
