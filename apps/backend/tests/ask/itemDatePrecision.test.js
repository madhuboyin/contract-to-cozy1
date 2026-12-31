const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const d = require('../../src/services/ask/support/itemDates.ts');
const { InventoryCreateInputSchema } = require('../../src/services/ask/support/commandInputs.ts');
const { isIncompleteInventoryRequest } = require('../../src/services/ask/askInventoryIntent.ts');
const { itemLeadFact } = require('../../src/services/ask/handlers/inventory.handler.ts');

const at = (day) => new Date(`${day}T00:00:00.000Z`);

test('a month or a year is kept as one, and read back as one', () => {
  for (const [text, words] of [['EXACT_DATE|2021-05-14', 'May 14, 2021'], ['MONTH|2021-05', 'May 2021'], ['YEAR|2021', '2021'], ['RANGE|2021-06-01|2021-08-31', 'Jun 1, 2021 to Aug 31, 2021']]) {
    assert.equal(d.itemDateError(text), null, text);
    const patch = d.itemDatePatch('purchasedOn', text);
    const stored = { ...patch, purchasedOn: at(patch.purchasedOn) };
    assert.equal(d.itemDateText(stored, 'purchasedOn'), text);
    assert.equal(d.itemDateWords(text), words);
  }
  assert.deepEqual(d.itemDatePatch('installedOn', null), { installedOn: null, installedOnPrecision: null, installedOnRangeEnd: null });
});

test('a date still to come, or half given, is refused', () => {
  const now = at('2026-12-31');
  assert.match(d.itemDateError('YEAR|2028', now), /future/);
  assert.match(d.itemDateError('MONTH|2027-03', now), /future/);
  assert.equal(d.itemDateError('YEAR|2026', now), null);
  assert.match(d.itemDateError('MONTH|2021', now), /month/);
});

test('adding an item takes a day, a month or a year, before and after the review', () => {
  const base = { name: 'Dishwasher', category: 'APPLIANCE', roomId: 'r1' };
  const read = (purchasedOn) => InventoryCreateInputSchema.parse({ ...base, purchasedOn }).purchasedOn;
  assert.equal(read({ precision: 'EXACT_DATE', value: '2021-05-14' }), '2021-05-14');
  assert.equal(read({ precision: 'MONTH', value: '2021-05' }), 'MONTH|2021-05');
  assert.equal(read('MONTH|2021-05'), 'MONTH|2021-05');
  assert.equal(read({ precision: 'UNKNOWN' }), null);
  assert.equal(read(null), null);
  assert.equal(InventoryCreateInputSchema.safeParse({ ...base, purchasedOn: { precision: 'YEAR', value: 'soon' } }).success, false);
});

test('"when did I buy it" says a year as a year', () => {
  const lead = itemLeadFact({ name: 'Dishwasher', purchasedOn: at('2021-01-01'), purchasedOnPrecision: 'YEAR' }, 'When did I buy my dishwasher?', at('2026-12-31'));
  assert.equal(lead.title, 'You bought Dishwasher in 2021');
});

test('the button under a finished home record asks for items with missing details', () => {
  assert.equal(isIncompleteInventoryRequest('Only show items with missing details'), true);
});
