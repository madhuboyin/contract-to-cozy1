const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// Finishing a task the forecast expects moves its next date (FRD v1.671). The real generator runs against an in-memory table.
const prismaModule = require('../../src/lib/prisma.ts');
const { reconcileForecast, settledByCompletion } = require('../../src/services/maintenancePrediction.service.ts');
const real = prismaModule.prisma;
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY);
let rows; let tasks; let nextId;

test.beforeEach(() => {
  nextId = 0; tasks = [];
  rows = [
    { id: 'late-filter', propertyId: 'p1', inventoryItemId: 'i1', taskName: 'Filter Change', predictedDate: ago(40), priority: 3, status: 'PENDING', booking: null },
    { id: 'late-tune', propertyId: 'p1', inventoryItemId: 'i1', taskName: 'Professional Tune-up', predictedDate: ago(60), priority: 4, status: 'PENDING', booking: null },
  ];
  const item = { id: 'i1', propertyId: 'p1', name: 'Furnace', category: 'HVAC', isVerified: true, sourceType: null, verificationSource: null, installedOn: null, purchasedOn: ago(1000), lastServicedOn: null };
  prismaModule.prisma = {
    property: { findUnique: async () => ({ id: 'p1' }) },
    propertyClimateSetting: { findUnique: async () => null },
    inventoryItem: { findMany: async () => [item] },
    propertyMaintenanceTask: { findMany: async () => tasks },
    maintenancePrediction: {
      findMany: async ({ where, include, select }) => rows.filter((row) => (!where.predictedDate || (row.predictedDate >= where.predictedDate.gte && row.predictedDate <= where.predictedDate.lte))
        && (!where.status || where.status.in.includes(row.status)) && !(select && where.booking && row.booking)).map((row) => (include ? { ...row, inventoryItem: item } : row)).sort((a, b) => a.predictedDate - b.predictedDate),
      deleteMany: async ({ where }) => { rows = rows.filter((row) => !where.id.in.includes(row.id)); },
      create: async ({ data }) => { rows.push({ id: `n${++nextId}`, booking: null, createdAt: new Date(), ...data }); },
      update: async ({ where, data }) => { Object.assign(rows.find((row) => row.id === where.id), data); },
    },
  };
});
test.after(() => { prismaModule.prisma = real; });

const of = (list, name) => list.filter((row) => row.taskName === name);
const daysUntil = (row) => (row.predictedDate - Date.now()) / DAY;

test('without a finished task the missed needs stay overdue', async () => {
  const list = await reconcileForecast('p1');
  assert.ok(list.some((row) => row.id === 'late-filter') && list.some((row) => row.id === 'late-tune'));
});

test('a finished filter change clears its overdue row and is next due three months later; the tune-up is untouched', async () => {
  await reconcileForecast('p1');
  tasks = [{ inventoryItemId: 'i1', title: 'Filter change for Furnace', status: 'COMPLETED', lastCompletedDate: ago(0) }];
  const list = await reconcileForecast('p1');
  const [next] = of(list, 'Filter Change');
  assert.ok(daysUntil(next) > 85 && daysUntil(next) < 95, String(daysUntil(next)));
  // Three or four in a year, as a month-end start rolls over.
  assert.ok([3, 4].includes(of(list, 'Filter Change').length), 'only the new schedule is left');
  assert.ok(list.some((row) => row.id === 'late-tune'));
});

test('a finished tune-up is not expected again for most of a year', async () => {
  await reconcileForecast('p1');
  tasks = [{ inventoryItemId: 'i1', title: 'Professional Tune-up for Furnace', status: 'COMPLETED', lastCompletedDate: ago(1) }];
  const list = await reconcileForecast('p1');
  assert.ok(of(list, 'Professional Tune-up').every((row) => daysUntil(row) > 300));
  assert.ok(list.some((row) => row.id === 'late-filter'));
});

test('a booked need, another item\'s task and a reopened task change nothing', async () => {
  rows[0].booking = { id: 'b1', status: 'CONFIRMED' };
  tasks = [{ inventoryItemId: 'i1', title: 'Filter Change', status: 'COMPLETED', lastCompletedDate: ago(0) }];
  assert.ok((await reconcileForecast('p1')).some((row) => row.id === 'late-filter'));
  rows[0].booking = null;
  tasks = [{ inventoryItemId: 'i2', title: 'Filter Change', status: 'COMPLETED', lastCompletedDate: ago(0) }, { inventoryItemId: 'i1', title: 'Filter Change', status: 'IN_PROGRESS', lastCompletedDate: ago(0) }];
  assert.ok((await reconcileForecast('p1')).some((row) => row.id === 'late-filter'));
});

test('a repeating task that came around keeps the completion that settled the need', async () => {
  const done = ago(70);
  tasks = [{ inventoryItemId: 'i1', title: 'Filter Change', status: 'PENDING', lastCompletedDate: done, completionMetadata: { returnedAfter: done.toISOString() } }];
  const [next] = of(await reconcileForecast('p1'), 'Filter Change');
  assert.ok(daysUntil(next) > 15 && daysUntil(next) < 25, String(daysUntil(next)));
});

test('one that came due again after the last time, and was missed, stays', () => {
  const now = new Date('2026-12-31T12:00:00');
  const row = (id, date) => ({ id, predictedDate: new Date(`${date}T12:00:00`) });
  assert.deepEqual(settledByCompletion([row('covered', '2026-07-01'), row('missed', '2026-09-01'), row('current', '2027-03-01'), row('replaced', '2027-02-10')], new Date('2026-06-01T15:00:00'), 3, [new Date('2027-03-01T12:00:00')], now), ['covered', 'replaced']);
});

test('finishing a renamed task counts for the need it was added for, and only that one', async () => {
  await reconcileForecast('p1');
  tasks = [{ inventoryItemId: 'i1', title: 'Swap the furnace filter', forecastRule: 'HVAC_FILTER_CHANGE', status: 'COMPLETED', lastCompletedDate: ago(0) }];
  const list = await reconcileForecast('p1');
  assert.equal(list.some((row) => row.id === 'late-filter'), false);
  assert.ok(of(list, 'Filter Change').every((row) => daysUntil(row) > 85));
  assert.ok(list.some((row) => row.id === 'late-tune'));
});
