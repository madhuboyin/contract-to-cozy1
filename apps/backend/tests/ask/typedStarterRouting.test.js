const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1' });

test('a starter question typed by hand reaches its authored answer instead of asking which request was meant', () => {
  for (const [message, operationId] of [
    ['What home care should I do this season?', 'SEASONAL_HOME_CARE'],
    ['Home care for this season', 'SEASONAL_HOME_CARE'],
    ['Get ready for next season', 'SEASONAL_HOME_CARE'],
    ['What should I do to get ready for next season?', 'SEASONAL_HOME_CARE'],
  ]) {
    const decision = route(message);
    assert.equal(decision.stage, 'DETERMINISTIC', message);
    assert.equal(decision.operation.operationId, operationId, message);
    assert.equal(decision.requiresClarification, false, message);
  }
});

test('a task that depends on a choice not yet made is not opened; the comparison is answered first', () => {
  assert.equal(route('Compare repair and replacement, then create a task for the option I choose.').operation.operationId, 'REPLACEMENT_GUIDANCE');
  assert.equal(route('Create a maintenance task.').operation.operationId, 'MAINTENANCE_TASK_CREATE');
  assert.equal(route('Add a task to replace the furnace filter').operation.operationId, 'MAINTENANCE_TASK_CREATE');
});

test('a furnace repair-or-replace question stays on the HVAC decision instead of moving into the data read', () => {
  const { resolveAskSemanticEntryDecision } = require('../../src/services/ask/semantic/semanticEntryDispatcher.ts');
  const decision = resolveAskSemanticEntryDecision({ rawMessage: 'Should I repair or replace my basement furnace?', routingStage: 'DETERMINISTIC', routingOperationId: 'HVAC_DECISION_START', requiresClarification: false, hasSemanticProvider: false });
  assert.equal(decision.shouldDispatchToSemanticEntry, false);
  const appliance = resolveAskSemanticEntryDecision({ rawMessage: 'Should I repair or replace my appliance?', routingStage: 'DETERMINISTIC', routingOperationId: 'REPLACEMENT_GUIDANCE', requiresClarification: false, hasSemanticProvider: false });
  assert.equal(appliance.shouldDispatchToSemanticEntry, true);
});
