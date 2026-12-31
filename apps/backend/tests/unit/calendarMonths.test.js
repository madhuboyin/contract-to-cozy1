const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// Repeating schedules keep to their day of the month (FRD v1.681).
const { addCalendarMonths, scheduleDay } = require('../../src/utils/calendarMonths.ts');
const { PropertyMaintenanceTaskService } = require('../../src/services/PropertyMaintenanceTask.service.ts');
const day = (text) => new Date(`${text}T00:00:00.000Z`);
const text = (date) => date.toISOString().slice(0, 10);

test('a short month gives its last day', () => {
  assert.equal(text(addCalendarMonths(day('2027-01-31'), 1)), '2027-02-28');
  assert.equal(text(addCalendarMonths(day('2027-01-31'), 2)), '2027-03-31');
  assert.equal(text(addCalendarMonths(day('2027-11-30'), 3)), '2028-02-29');
  assert.equal(text(addCalendarMonths(day('2028-02-29'), 12)), '2029-02-28');
  assert.equal(addCalendarMonths(new Date('2027-01-31T17:30:00Z'), 1).toISOString(), '2027-02-28T17:30:00.000Z');
});

test('the remembered day counts only while the date still follows from it', () => {
  assert.equal(scheduleDay(day('2027-02-28'), 31), 31);
  assert.equal(scheduleDay(day('2027-02-28'), null), 28);
  assert.equal(scheduleDay(day('2027-03-15'), 31), 15, 'someone moved it');
});

/** Finishes the task on each due date in turn, the way the saved row carries it. */
const run = (start, frequency, times, change) => {
  let task = { actionKey: null, isRecurring: true, frequency, nextDueDate: day(start), recurrenceDay: null, completionMetadata: null };
  const dates = [];
  for (let n = 0; n < times; n += 1) {
    if (change && n === change.at) task = { ...task, nextDueDate: day(change.to) };
    task = { ...task, ...PropertyMaintenanceTaskService.buildStatusUpdateData(task, 'COMPLETED', 'u1', undefined, undefined, undefined, { completedAt: new Date(task.nextDueDate.getTime() - 3_600_000) }) };
    dates.push(text(task.nextDueDate));
  }
  return dates;
};

test('a task finished each time returns to its own day after a short month', () => {
  assert.deepEqual(run('2027-01-31', 'MONTHLY', 4), ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  assert.deepEqual(run('2027-01-30', 'MONTHLY', 2), ['2027-02-28', '2027-03-30']);
  assert.deepEqual(run('2028-02-29', 'ANNUALLY', 4), ['2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  assert.deepEqual(run('2027-08-31', 'QUARTERLY', 3), ['2027-11-30', '2028-02-29', '2028-05-31']);
  assert.deepEqual(run('2027-01-15', 'MONTHLY', 2), ['2027-02-15', '2027-03-15']);
});

test('a date someone moves is the day it keeps to from then on', () => {
  assert.deepEqual(run('2027-01-31', 'MONTHLY', 3, { at: 1, to: '2027-03-10' }), ['2027-02-28', '2027-04-10', '2027-05-10']);
});

test('one finished late skips the dates already gone by and keeps its day', () => {
  const task = { actionKey: null, isRecurring: true, frequency: 'MONTHLY', nextDueDate: day('2027-01-31'), recurrenceDay: null, completionMetadata: null };
  const next = PropertyMaintenanceTaskService.buildStatusUpdateData(task, 'COMPLETED', 'u1', undefined, undefined, undefined, { completedAt: day('2027-03-05') });
  assert.equal(text(next.nextDueDate), '2027-03-31');
});
