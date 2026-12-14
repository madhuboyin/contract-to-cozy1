const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { inventoryCorrectionFieldFor } = require('../../src/services/ask/handlers/inventory.handler.ts');
const { requestedRoomName, roomNameMatches } = require('../../src/services/ask/support/roomScope.ts');

test('room and inventory priority prompts route to the operation that can honor their scope', () => {
  const expected = new Map([
    ['How many inventory items are in the kitchen?', 'INVENTORY_LOOKUP'],
    ['Which appliances are missing a serial number?', 'INVENTORY_LOOKUP'],
    ['The installation date on my basement furnace is wrong.', 'INVENTORY_ITEM_CORRECT'],
    ['Move my refrigerator to the basement.', 'INVENTORY_ITEM_CORRECT'],
  ]);
  for (const [message, operationId] of expected) assert.equal(resolveAskOperation(message).operationId, operationId, message);
  for (const message of ['The installation date on my basement furnace is wrong.', 'Move my refrigerator to the basement.']) {
    const decision = resolveAskRoutingCascade(message, { localRoutingEnabled: true });
    assert.equal(decision.operation.operationId, 'INVENTORY_ITEM_CORRECT', message);
    assert.equal(decision.stage, 'PROVISIONAL', message);
    assert.equal(decision.requiresClarification, false, message);
  }
  assert.equal(inventoryCorrectionFieldFor('Move my refrigerator to the basement.'), 'roomId');
});

test('room scope resolves recorded names first and preserves an explicitly requested empty room', () => {
  assert.equal(requestedRoomName('Show inventory in the upstairs kitchen', ['Kitchen', 'Upstairs Kitchen']), 'Upstairs Kitchen');
  assert.equal(requestedRoomName('Show my basement furnace', ['HVAC Room']), 'basement');
  assert.equal(roomNameMatches('Basement', 'basement'), true);
  assert.equal(roomNameMatches('HVAC Room', 'basement'), false);
});
