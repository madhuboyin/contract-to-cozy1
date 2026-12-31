require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const { eventAddEditorFields } = require('../../src/services/ask/support/homeEventAddEditor');
const { AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract');
const { eventAddCaptureRequest } = require('../../src/services/ask/conversationalUnderstanding/conversationalCapture');

const options = { rooms: [{ id: 'r1', name: 'Kitchen' }], items: [{ id: 'i1', name: 'Oven', roomId: 'r1' }, { id: 'i2', name: 'Kettle', roomId: null }, { id: 'i3', name: 'Mower', roomId: 'gone' }] };

test('choosing an item suggests the room it is in, only when that room can be chosen', () => {
  const item = eventAddEditorFields(options).find((field) => field.key === 'inventoryItemId');
  assert.deepEqual(item.options.map((option) => option.fills ?? null), [{ field: 'roomId', value: 'r1' }, null, null]);
});

test('the suggestion and the plain visibility choices reach the client', () => {
  const request = AskCaptureRequestSchema.parse(eventAddCaptureRequest('v1', {}, options));
  const field = (key) => request.editor.fields.find((candidate) => candidate.key === key);
  assert.deepEqual(field('inventoryItemId').options[0].fills, { field: 'roomId', value: 'r1' });
  assert.deepEqual(field('visibility').options.map((option) => option.label), ['Everyone in my household', 'Only me', 'Household, and reports for buyers']);
});
