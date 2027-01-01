const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// Name, type, period and audience of a Home Record. The fake database answers from one row; what is asserted is what would be written and what is refused.
let row; let updates; let count;
const prismaPath = require.resolve('../../src/lib/prisma.ts');
require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: { prisma: {
  propertyRecord: {
    findFirst: async ({ where }) => (row && !(where.visibility && where.visibility !== row.visibility) ? row : null),
    updateMany: async ({ where, data }) => { updates.push({ where, data }); return { count }; },
  },
} } };
const { HomeRecordsService } = require('../../src/services/homeRecords.service.ts');
const service = new HomeRecordsService();
service.syncWorkItem = async () => undefined;
test.beforeEach(() => { row = { recordType: 'OTHER', visibility: 'HOUSEHOLD', effectiveFrom: null, effectiveTo: null, versions: [] }; updates = []; count = 1; });
const set = (role, input) => service.setDetails({ propertyId: 'p1', recordId: 'r1', userId: 'u1', role, ...input });
const refused = (code) => (error) => error?.code === code;

test('only what was given is written, and the type is written only while nothing was read', async () => {
  await set('CONTRIBUTOR', { title: '  Roof warranty ', recordType: 'WARRANTY' });
  assert.deepEqual(updates[0].data, { title: 'Roof warranty', recordType: 'WARRANTY' });
  assert.deepEqual(updates[0].where.versions, { none: { extractedFacts: { some: {} } } });
  row.versions = [{ id: 'v1' }];
  await assert.rejects(() => set('OWNER', { recordType: 'WARRANTY' }), refused('PROPERTY_RECORD_TYPE_SETTLED'));
  await set('OWNER', { title: 'New name', recordType: 'OTHER' });
  assert.deepEqual(updates[1].data, { title: 'New name' });
});

test('the audience is an owner’s to change; a record hidden from a contributor is not found', async () => {
  await assert.rejects(() => set('CONTRIBUTOR', { visibility: 'OWNER_ONLY' }), refused('PROPERTY_RECORD_VISIBILITY_OWNER_ONLY'));
  await set('OWNER', { visibility: 'OWNER_ONLY' });
  assert.deepEqual(updates[0].data, { visibility: 'OWNER_ONLY' });
  row.visibility = 'OWNER_ONLY';
  await assert.rejects(() => set('CONTRIBUTOR', { title: 'x' }), refused('PROPERTY_RECORD_NOT_FOUND'));
  assert.equal(updates.length, 1);
});

test('an end before the recorded start, or a record changed meanwhile, is refused', async () => {
  row.effectiveFrom = new Date('2026-06-01');
  await assert.rejects(() => set('OWNER', { effectiveTo: new Date('2026-01-01') }), refused('PROPERTY_RECORD_PERIOD_INVALID'));
  assert.equal(updates.length, 0);
  count = 0;
  await assert.rejects(() => set('OWNER', { title: 'x' }), refused('PROPERTY_RECORD_CHANGED'));
});
