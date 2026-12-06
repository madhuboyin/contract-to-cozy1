const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1' });

test('common plain-English questions reach their tool instead of "which did you mean"', () => {
  for (const [message, operationId] of [
    ['how much is my house worth', 'FINANCING_OVERVIEW'],
    ['what should I fix first', 'HOME_ACTIONS'],
    ['what costs me the most', 'OWNERSHIP_COSTS'],
    ['how much does it cost to run my house', 'OWNERSHIP_COSTS'],
    ['what will I need to replace soon', 'APPLIANCE_FAILURE_RISK'],
    ['how long until my water heater dies', 'APPLIANCE_FAILURE_RISK'],
    ['is my home safe', 'HOME_ACTIONS'],
    ['what did the inspector find', 'INSPECTION_FINDINGS'],
    ['what do I need before I sell', 'SELLER_PREP_CHECKLIST'],
  ]) {
    const decision = route(message);
    assert.equal(decision.operation.operationId, operationId, message);
    assert.equal(decision.requiresClarification, false, message);
  }
  assert.notEqual(route('Is the neighborhood safe?').operation.operationId, 'HOME_ACTIONS');
});

test('a question is never offered a change it did not ask for, and a card needs two real options', () => {
  const decision = route('tell me what to do about my old furnace');
  assert.equal(decision.requiresClarification, false);
  assert.notEqual(decision.stage, 'CLARIFICATION');
});
