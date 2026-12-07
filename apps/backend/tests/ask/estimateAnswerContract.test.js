const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { ESTIMATE_OPERATIONS, deriveAnswerMode } = require('../../src/services/ask/support/answerModes.ts');
const { ESTIMATE_DISCLOSURES, enforceEstimateAnswerContract } = require('../../src/services/ask/support/estimateAnswerContract.ts');
const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');

const base = () => ({ status: 'ANSWERED', reasonCode: 'READY', blocks: [{ type: 'SUMMARY', id: 'summary', title: 'Estimate', body: 'About $10,000.', tone: 'DEFAULT', actions: [] }], suggestions: [] });

test('ANS-006 estimate mode and disclosure declarations are the same complete registry', () => {
  assert.deepEqual([...ESTIMATE_OPERATIONS].sort(), Object.keys(ESTIMATE_DISCLOSURES).sort());
  for (const operationId of ESTIMATE_OPERATIONS) {
    assert.ok(ASK_OPERATION_DEFINITIONS[operationId], operationId);
    assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId, hasProperty: true }), 'ESTIMATE', operationId);
    assert.ok(ESTIMATE_DISCLOSURES[operationId].length > 20, operationId);
  }
});

test('every settled estimate gets visible status, material assumptions, range semantics, and source/as-of context', () => {
  for (const operationId of ESTIMATE_OPERATIONS) {
    const governed = enforceEstimateAnswerContract(base(), operationId);
    const disclosure = governed.blocks.at(-1);
    assert.equal(disclosure.type, 'LIMITATION', operationId);
    assert.equal(disclosure.id, 'estimate-disclosure', operationId);
    assert.match(disclosure.body, /planning estimate, not a quote/i, operationId);
    assert.match(disclosure.body, /Material assumptions:/, operationId);
    assert.match(disclosure.body, /range.*point estimate/i, operationId);
    assert.match(disclosure.body, /Source and as-of dates/i, operationId);
  }
});

test('the disclosure is idempotent and does not relabel non-estimates or unsettled results', () => {
  const once = enforceEstimateAnswerContract(base(), 'ITEM_REPLACEMENT_COST');
  assert.equal(enforceEstimateAnswerContract(once, 'ITEM_REPLACEMENT_COST'), once);
  const ordinary = base();
  assert.equal(enforceEstimateAnswerContract(ordinary, 'INVENTORY_LOOKUP'), ordinary);
  const pending = { ...base(), status: 'NEEDS_CLARIFICATION' };
  assert.equal(enforceEstimateAnswerContract(pending, 'ITEM_REPLACEMENT_COST'), pending);
});

test('the shared persistence finalizer appends the disclosure before storage', async () => {
  const finalized = await finalizeSuggestedNextActionsWithReport({ result: base(), executionId: 'e', userId: 'u', sessionId: 's', propertyId: null, operationId: 'ITEM_REPLACEMENT_COST', message: 'cost?' }, { producers: [], nowMs: (() => { let n = 0; return () => ++n; })() });
  assert.ok(finalized.result.blocks.some((block) => block.id === 'estimate-disclosure'));
});

test('the estimate disclosure is one point per line, so the card shows a list and not a paragraph', () => {
  const governed = enforceEstimateAnswerContract(base(), 'CAPITAL_ITEM_FUNDING_GOAL');
  const lines = governed.blocks.at(-1).body.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^This is a planning estimate, not a quote\.$/);
  assert.match(lines[1], /^Material assumptions: /);
});
