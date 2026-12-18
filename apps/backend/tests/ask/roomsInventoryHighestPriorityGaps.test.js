const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { approximateInventorySeason, inventoryCorrectionFieldFor, inventoryCreateSeedFromMessage, itemLeadFact, statedDestinationRoomId } = require('../../src/services/ask/handlers/inventory.handler.ts');
const { requestedRoomName, roomNameMatches, statedRoomPhrase } = require('../../src/services/ask/support/roomScope.ts');
const { roomRenameRequestFromMessage } = require('../../src/services/ask/support/roomRenameSeed.ts');
const { roomCreateSeedFromMessage } = require('../../src/services/ask/support/roomCreateSeed.ts');
const { roomRenameKindMatches } = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');

test('room and inventory priority prompts route to the operation that can honor their scope', () => {
  const expected = new Map([
    ['How many inventory items are in the kitchen?', 'DATA_POINT_READ'],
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
  assert.equal(requestedRoomName("What's in the cellar?", ['Basement']), 'Basement');
  assert.equal(roomNameMatches('Basement', 'cellar'), true);
  assert.equal(statedRoomPhrase("What's in the cellar?", 'basement'), 'basement');
});

test('conversational room and inventory prompts route without fuzzy unrelated fallbacks', () => {
  const expected = new Map([
    ["What's in the cellar?", 'INVENTORY_LOOKUP'],
    ["Where'd we put the fridge?", 'INVENTORY_LOOKUP'],
    ['Do we already have a dishwasher listed in the kitchen?', 'INVENTORY_LOOKUP'],
    ['I just got a washer for the laundry room—add it.', 'INVENTORY_ITEM_CREATE'],
    ['The furnace was put in around summer 2019, not 2021.', 'INVENTORY_ITEM_CORRECT'],
    ['Call the spare bedroom Study from now on.', 'ROOM_RENAME'],
    ["Show me the stuff that isn't tied to a specific room.", 'INVENTORY_LOOKUP'],
    ['Which room has the fewest things logged?', 'INVENTORY_LOOKUP'],
    ['Anything expensive in the basement?', 'INVENTORY_LOOKUP'],
    ['Put the fridge downstairs instead.', 'INVENTORY_ITEM_CORRECT'],
  ]);
  for (const [message, operationId] of expected) {
    assert.equal(resolveAskOperation(message).operationId, operationId, message);
    const decision = resolveAskRoutingCascade(message, { localRoutingEnabled: true });
    assert.equal(decision.operation.operationId, operationId, message);
  }
});

test('conversational writes seed only explicit item, room, and rename values', () => {
  assert.deepEqual(
    inventoryCreateSeedFromMessage('I just got a washer for the laundry room—add it.', [{ id: 'laundry-1', name: 'Laundry' }]),
    { entered: { name: 'Washer', category: 'APPLIANCE', roomId: 'laundry-1' } },
  );
  assert.deepEqual(roomRenameRequestFromMessage('Call the spare bedroom Study from now on.'), {
    subject: 'the spare bedroom', newName: 'Study',
  });
  assert.equal(inventoryCorrectionFieldFor('The furnace was put in around summer 2019, not 2021.'), 'installedOn');
  assert.equal(inventoryCorrectionFieldFor('Put the fridge downstairs instead.'), 'roomId');
  assert.deepEqual(approximateInventorySeason('The furnace was put in around summer 2019, not 2021.'), {
    value: '2019-06-01', datePrecision: 'RANGE', dateRangeEnd: '2019-08-31', label: 'Summer 2019',
  });
  assert.deepEqual(roomCreateSeedFromMessage('Add a room called Utility Room on level -1.'), { name: 'Utility Room', floorLevel: -1 });
  assert.deepEqual(itemLeadFact({ name: 'Refrigerator', room: { name: 'Kitchen' }, purchasedOn: null }, "Where'd we put the fridge?"), {
    title: 'Refrigerator is in the Kitchen', sentence: 'Refrigerator is recorded in the Kitchen. ',
  });
  const bedrooms = [{ name: 'Master', type: 'BEDROOM' }, { name: 'QA Study Room 2', type: 'BEDROOM' }];
  assert.deepEqual(roomRenameKindMatches('the guest bedroom', bedrooms), []);
  // RI-30 (FRD 1.620): "spare" is a qualifier like "guest"; with no Spare room recorded nothing matches.
  assert.deepEqual(roomRenameKindMatches('the spare bedroom', bedrooms), []);
});

test('home-document wording routes to the document lookup', () => {
  for (const message of [
    'Which documents are on file for my home?',
    'Which manuals are on file?',
    'Which version of my furnace manual is current?',
  ]) assert.equal(resolveAskOperation(message).operationId, 'DOCUMENT_LOOKUP', message);
  assert.equal(resolveAskOperation('Find the Carrier warranty I added today.').operationId, 'WARRANTY_LOOKUP');
  assert.equal(resolveAskOperation('Attach the furnace manual to my furnace.').operationId, 'INVENTORY_ITEM_RECORD_LINK');
});

test('a move names its destination only when exactly one recorded room matches', () => {
  const options = [{ label: 'No room', value: 'NONE' }, { label: 'Kitchen', value: 'k' }, { label: 'Basement', value: 'b' }];
  assert.equal(statedDestinationRoomId('Move my refrigerator to the basement.', options), 'b');
  assert.equal(statedDestinationRoomId('Move the fridge into the cellar', options), 'b');
  assert.equal(statedDestinationRoomId('Move my refrigerator to the garage.', options), null);
  assert.equal(statedDestinationRoomId('Move my refrigerator', options), null);
});
