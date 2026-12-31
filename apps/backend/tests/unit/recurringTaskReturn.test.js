const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const prismaModule = require('../../src/lib/prisma.ts');
const { returnsOn, returnRecurringTasks, cameAround } = require('../../src/services/recurringTaskReturn.service.ts');
const real = prismaModule.prisma;
test.after(() => { prismaModule.prisma = real; });
const NOW = new Date('2026-12-31T12:00:00Z');
const inDays = (days) => new Date(NOW.getTime() + days * 86_400_000);

test('a task returns up to a month early, and not before half its interval', () => {
  const due = new Date('2027-06-30T00:00:00Z');
  assert.equal(returnsOn(due, 'ANNUALLY').toISOString(), '2027-05-31T00:00:00.000Z');
  assert.equal(returnsOn(due, 'WEEKLY').toISOString(), '2027-06-26T12:00:00.000Z');
  assert.equal(returnsOn(due, 'DAILY').toISOString(), '2027-06-29T12:00:00.000Z');
});

test('only a finished repeating task whose time has come goes back, keeping its history, and a change made meanwhile wins', async () => {
  const task = (id, frequency, due, extra = {}) => ({ id, frequency, nextDueDate: due, lastCompletedDate: inDays(-60), completionMetadata: { notes: 'kept' }, updatedAt: inDays(-60), ...extra });
  const writes = []; let where;
  prismaModule.prisma = { propertyMaintenanceTask: {
    findMany: async (args) => { where = args.where; return [task('soon', 'QUARTERLY', inDays(20)), task('late', 'MONTHLY', inDays(-30)), task('weekly', 'WEEKLY', inDays(6)), task('broken', 'MONTHLY', inDays(1)), task('changed', 'MONTHLY', inDays(1))]; },
    updateMany: async (args) => { if (args.where.id === 'broken') throw new Error('no'); if (args.where.id === 'changed') return { count: 0 }; writes.push(args); return { count: 1 }; },
  } };
  assert.equal(await returnRecurringTasks({ propertyId: 'p1', now: NOW }), 2);
  assert.deepEqual([where.propertyId, where.status, where.isRecurring, where.seasonalChecklistItemId], ['p1', 'COMPLETED', true, null]);
  assert.deepEqual(writes.map((write) => write.where.id), ['soon', 'late']);
  assert.equal(writes[0].where.updatedAt.getTime(), inDays(-60).getTime());
  assert.deepEqual(writes[0].data, { status: 'PENDING', completionMetadata: { notes: 'kept', returnedAfter: inDays(-60).toISOString() } });
  assert.equal(cameAround({ lastCompletedDate: inDays(-60), completionMetadata: writes[0].data.completionMetadata }), true);
  assert.equal(cameAround({ lastCompletedDate: inDays(-1), completionMetadata: writes[0].data.completionMetadata }), false, 'an older return says nothing about a later completion');
});
