// Owner request 2026-12-15: room names compared without case/extra spaces; a basement room checked against the home profile; item duplicates warned.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { roomNameKey, normalizeRoomName, isBasementRoom, profileSaysNoBasement } = require('../../src/services/inventoryRoomRules.ts');
const { inventoryNameKey, inventorySerialKey } = require('../../src/services/ask/handlers/inventory.handler.ts');

test('room names match by key', () => {
  assert.equal(roomNameKey('  Home  Office '), roomNameKey('home office'));
  assert.equal(normalizeRoomName('  Home   office '), 'Home office');
});

test('a basement room on a home whose profile has no basement is flagged; an unknown profile is not', () => {
  assert.ok(isBasementRoom({ type: 'BASEMENT', name: 'Downstairs' }));
  assert.ok(isBasementRoom({ type: 'OTHER', name: 'Wine cellar' }));
  assert.ok(!isBasementRoom({ type: 'OFFICE', name: 'Office' }));
  assert.match(profileSaysNoBasement({ basementConfiguration: 'NONE' }), /no basement/);
  assert.match(profileSaysNoBasement({ basementConfiguration: 'UNKNOWN', foundationType: 'SLAB' }), /slab foundation/);
  assert.equal(profileSaysNoBasement({ basementConfiguration: 'UNKNOWN', foundationType: 'UNKNOWN' }), null);
  assert.equal(profileSaysNoBasement({ basementConfiguration: 'FINISHED', foundationType: 'BASEMENT' }), null);
});

test('item names and serial numbers compare loosely', () => {
  assert.equal(inventoryNameKey(' Test  Dehumidifier '), inventoryNameKey('test dehumidifier'));
  assert.equal(inventorySerialKey('sn-12 34'), inventorySerialKey('SN1234'));
});
