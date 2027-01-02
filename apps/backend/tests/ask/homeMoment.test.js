const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
require('../../src/services/ask/askOrchestrator.service.ts');
const { enterAskExecutionContext } = require('../../src/services/ask/askExecutionContext.ts');
const { atHome, homeMoment, momentSeed, movedTo } = require('../../src/services/ask/support/homeMoment.ts');

// A day and a time at the home, kept as one moment (FRD 1.706).
test('a day and time are the home’s, in winter and in summer', () => {
  enterAskExecutionContext({ propertyTimezone: 'America/New_York' });
  assert.equal(homeMoment('2027-01-15', '14:30'), '2027-01-15T19:30:00.000Z');
  assert.equal(homeMoment('2027-07-15', '14:30'), '2027-07-15T18:30:00.000Z');
  assert.deepEqual(atHome('2027-07-15T02:00:00.000Z'), { day: '2027-07-14', time: '22:00' });
});
test('reopening a form and saving it again changes nothing', () => {
  enterAskExecutionContext({ propertyTimezone: 'America/Los_Angeles' });
  for (const [recorded, meaning] of [['2027-03-12T17:15:00.000Z', 'APPOINTMENT'], ['2027-03-13T07:59:00.000Z', 'DEADLINE'], ['2027-03-12T22:00:00.000Z', 'DEADLINE'], ['2027-03-12T22:00:00.000Z', 'DONE'], ['2027-03-12T22:00:00.000Z', 'EXPECTED']]) {
    const seed = momentSeed(recorded, 'day', 'time');
    assert.equal(seed.day.value, '2027-03-12');
    assert.equal(movedTo(recorded, seed.day.value, seed.time, meaning), null, `${recorded} ${meaning}`);
  }
  assert.equal(momentSeed('2027-03-13T07:59:00.000Z', 'day', 'time').time, undefined, 'a time nobody gave is not shown as one');
});
test('a day without a time: a deadline runs to its end, a finished thing is midday, a blank day changes nothing', () => {
  enterAskExecutionContext({ propertyTimezone: 'America/New_York' });
  assert.equal(movedTo(null, '2027-01-15', undefined, 'DEADLINE'), '2027-01-16T04:59:00.000Z');
  assert.equal(movedTo('2027-01-15T22:00:00.000Z', '2027-01-15', undefined, 'DEADLINE'), '2027-01-16T04:59:00.000Z', 'clearing the time');
  assert.equal(movedTo(null, '2027-01-15', undefined, 'DONE'), '2027-01-15T17:00:00.000Z');
  assert.equal(movedTo('2027-01-15T22:00:00.000Z', undefined, undefined, 'DEADLINE'), null);
});
test('no Ask answer sends anyone to the website’s Purchase tools', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const root = path.resolve(__dirname, '../../src/services/ask/handlers');
  for (const file of fs.readdirSync(root)) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /Purchase tools/, file);
});
