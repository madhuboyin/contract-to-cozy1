const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { prisma } = require('../../src/lib/prisma.ts');
const { getItemCard, getItemCardHistory, lifeOf, warrantyTiming } = require('../../src/services/itemCard.service.ts');
const { propertyAuthMiddleware } = require('../../src/middleware/propertyAuth.middleware.ts');
const { authenticate } = require('../../src/middleware/auth.middleware.ts');
const router = require('../../src/routes/roomInsights.routes.ts').default;

const now = new Date('2026-12-29T15:00:00.000Z');
const at = (text) => new Date(`${text}T00:00:00.000Z`);
const baseItem = {
  id: 'i1', name: 'Dishwasher', assetType: null, category: 'APPLIANCE', condition: 'FAIR', brand: 'Bosch', manufacturer: null, model: null, modelNumber: 'SHP78', serialNo: null, serialNumber: null,
  installedOn: at('2017-01-01'), installedOnPrecision: 'YEAR', purchasedOn: at('2017-03-04'), purchasedOnPrecision: 'EXACT_DATE', lastServicedOn: null, expectedExpiryDate: null, insurancePolicyId: null,
  coverageNotRequired: false, coverageEvidenceStatus: 'UNKNOWN', room: { name: 'Kitchen' }, property: { timezone: 'America/Chicago' }, documents: [{ id: 'd1', name: 'receipt.jpg' }],
};
const warranty = (id, start, end) => ({ id, propertyId: 'p1', providerName: id, category: 'APPLIANCE', coverageDetails: null, startDate: at(start), expiryDate: at(end), updatedAt: now });

/** Replaces the reads for one test; every call is kept. Any write would hit the real client and fail. */
function withReads(t, over = {}) {
  const calls = {};
  const reads = { 'inventoryItem.findFirst': baseItem, 'recallMatch.findMany': [], 'warranty.findMany': [], 'propertyMaintenanceTask.findMany': [], 'homeEvent.findMany': [], 'homeEvent.count': 0, 'propertyRecordLink.findMany': [], 'replaceRepairAnalysis.findFirst': null, ...over };
  for (const [name, value] of Object.entries(reads)) {
    const [model, method] = name.split('.');
    const original = prisma[model][method];
    prisma[model][method] = async (args) => { calls[name] = args; if (value instanceof Error) throw value; return value; };
    t.after(() => { prisma[model][method] = original; });
  }
  return calls;
}

test('gathers one item: cover in force first, dates only as exact as recorded, tasks and history in plain words', async (t) => {
  withReads(t, {
    'warranty.findMany': [warranty('Old', '2017-03-04', '2019-03-04'), warranty('Shield', '2026-01-01', '2028-01-01')],
    'propertyMaintenanceTask.findMany': [{ id: 'far', title: 'Descale', nextDueDate: at('2027-06-01'), status: 'PENDING' }, { id: 't', title: 'Clean the filter', nextDueDate: at('2026-12-01'), status: 'PENDING' }, { id: 'done', title: 'Old', nextDueDate: null, status: 'COMPLETED' }],
    'homeEvent.findMany': Array.from({ length: 7 }, (_, i) => ({ id: `h${i}`, type: i ? 'MAINTENANCE' : 'REPAIR', title: `Event ${i}`, summary: i ? null : 'New pump.', amount: i ? null : 240, currency: 'USD', occurredAt: at('2025-08-01'), datePrecision: 'MONTH', documents: i ? [] : [{ document: { id: 'inv', name: 'invoice.pdf' } }] })),
    'recallMatch.findMany': [{ id: 'r', status: 'NEEDS_CONFIRMATION', recall: { title: 'Cord', hazard: 'Fire' } }],
    'replaceRepairAnalysis.findFirst': { verdict: 'REPLACE_SOON', summary: 'Near the end.', computedAt: at('2026-12-03') },
  });
  const card = await getItemCard('u1', 'p1', 'i1', 'OWNER', now);
  assert.deepEqual(card.about, ['Appliance', 'Kitchen']);
  assert.deepEqual(Object.fromEntries(card.facts.map((f) => [f.label, f.value])), { Brand: 'Bosch', Model: 'SHP78', Purchased: 'Mar 4, 2017', Installed: '2017', Condition: 'Fair' });
  assert.deepEqual(card.warranties.map((w) => [w.status, w.timing]), [['ACTIVE', 'Until Jan 1, 2028'], ['EXPIRED', 'Ended Mar 4, 2019']]);
  assert.deepEqual(card.tasks.tasks.map((x) => x.timing), ['Was due Dec 1, 2026']);
  assert.deepEqual(card.tasks.all.map((x) => [x.id, x.state, x.asks.map((a) => [a.operationId, a.entityId])]), [
    ['t', 'OVERDUE', [['MAINTENANCE_TASK_COMPLETE', 't'], ['MAINTENANCE_TASK_UPDATE', 't']]], ['far', 'LATER', [['MAINTENANCE_TASK_COMPLETE', 'far'], ['MAINTENANCE_TASK_UPDATE', 'far']]]]);
  assert.deepEqual(card.tasks.all.map((x) => x.howTo), [null, null], 'a title that does not name one routine job gets no steps');
  assert.deepEqual([card.history.items.length, card.history.more], [7, 0], 'all of it, not the first few');
  assert.deepEqual(card.history.items[0], { id: 'h0', title: 'Event 0', date: 'Aug 2025', repair: true, note: 'New pump.', cost: '$240', documents: [{ kind: 'legacy', id: 'inv', title: 'invoice.pdf' }] });
  assert.deepEqual(card.recalls, [{ id: 'r', title: 'Cord', hazard: 'Fire', confirmed: false }]);
  assert.equal(card.advice.verdict, 'Plan to replace it soon');
  assert.deepEqual(card.documents, [{ kind: 'legacy', id: 'd1', title: 'receipt.jpg' }]);
  assert.deepEqual(card.missing, ['Serial number']);
  assert.equal(card.asks.warranty, null, 'one is recorded already');
});

test('a part that fails is null, the rest stays, and it is not called missing', async (t) => {
  const down = new Error('down');
  withReads(t, { 'warranty.findMany': down, 'recallMatch.findMany': down, 'homeEvent.findMany': down, 'propertyMaintenanceTask.findMany': down, 'propertyRecordLink.findMany': down, 'inventoryItem.findFirst': { ...baseItem, documents: [] } });
  const card = await getItemCard('u1', 'p1', 'i1', 'OWNER', now);
  assert.deepEqual([card.recalls, card.warranties, card.tasks, card.history, card.documents], [null, null, null, null, null]);
  assert.equal(card.name, 'Dishwasher');
  assert.equal(card.asks.warranty, null, 'no warranty is not known, so none is offered to add');
  assert.deepEqual(card.missing, ['Serial number']);
});

test('reads stay inside this home, hide other people\'s private history and use only this person\'s current advice', async (t) => {
  const calls = withReads(t, { 'propertyMaintenanceTask.findMany': [{ id: 't1', title: 'Done', nextDueDate: null, status: 'COMPLETED' }, { id: 't2', title: 'Open', nextDueDate: null, status: 'PENDING' }] });
  await getItemCard('u1', 'p1', 'i1', 'VIEWER', now);
  assert.deepEqual(calls['inventoryItem.findFirst'].where.AND[0], { id: 'i1', propertyId: 'p1' });
  for (const name of ['recallMatch.findMany', 'propertyMaintenanceTask.findMany', 'replaceRepairAnalysis.findFirst']) {
    assert.deepEqual([calls[name].where.propertyId, calls[name].where.inventoryItemId], ['p1', 'i1'], name);
  }
  assert.equal(calls['warranty.findMany'].where.propertyId, 'p1');
  assert.equal(calls['homeEvent.findMany'].where.propertyId, 'p1');
  // A finished task's event names the task, not the item; without this a serviced appliance read "Nothing recorded yet".
  assert.deepEqual(calls['homeEvent.findMany'].where.AND, [
    { OR: [{ inventoryItemId: 'i1' }, { sourceEntityType: 'PROPERTY_MAINTENANCE_TASK', sourceEntityId: { in: ['t1', 't2'] } }] },
    { OR: [{ visibility: { not: 'PRIVATE' } }, { createdById: 'u1' }] },
  ]);
  assert.deepEqual([calls['replaceRepairAnalysis.findFirst'].where.currentMarker, calls['replaceRepairAnalysis.findFirst'].where.homeownerProfile], ['CURRENT', { userId: 'u1' }]);
});

test('history without its documents still shows, and without its tasks says it could not be read', async (t) => {
  const event = { id: 'h', type: 'REPAIR', title: 'Pump', summary: null, amount: null, currency: null, occurredAt: at('2025-08-01'), datePrecision: 'EXACT_DATE', documents: [] };
  withReads(t, { 'homeEvent.findMany': [event], 'propertyRecordLink.findMany': new Error('down') });
  assert.equal((await getItemCard('u1', 'p1', 'i1', 'OWNER', now)).history.items[0].documents, null);
  withReads(t, { 'homeEvent.findMany': [event], 'propertyMaintenanceTask.findMany': new Error('down') });
  const card = await getItemCard('u1', 'p1', 'i1', 'OWNER', now);
  assert.deepEqual([card.tasks, card.history], [null, null]);
});

test('history past the first page: how many are left, where to go on from, and the same rules as the first page', async (t) => {
  const event = (id, day) => ({ id, type: 'MAINTENANCE', title: id, summary: null, amount: null, currency: null, occurredAt: at(day), datePrecision: 'EXACT_DATE', documents: [] });
  const calls = withReads(t, { 'homeEvent.findMany': [event('b', '2025-08-02'), event('a', '2025-08-01')], 'homeEvent.count': 5, 'propertyMaintenanceTask.findMany': [{ id: 't1', title: 'Done', nextDueDate: null, status: 'COMPLETED' }] });
  const first = (await getItemCard('u1', 'p1', 'i1', 'OWNER', now)).history;
  assert.deepEqual([first.more, first.next], [3, `${at('2025-08-01').getTime()}_a`]);
  const rules = calls['homeEvent.findMany'].where.AND;
  const second = await getItemCardHistory('u1', 'p1', 'i1', 'OWNER', first.next);
  assert.deepEqual(second.items.map((e) => e.id), ['b', 'a']);
  assert.deepEqual(calls['homeEvent.findMany'].where.AND, [...rules, { OR: [{ occurredAt: { lt: at('2025-08-01') } }, { occurredAt: at('2025-08-01'), id: { lt: 'a' } }] }]);
  assert.deepEqual(calls['homeEvent.count'].where, calls['homeEvent.findMany'].where);
  assert.equal(calls['propertyMaintenanceTask.findMany'].where.propertyId, 'p1');
  withReads(t, { 'homeEvent.findMany': [event('z', '2020-01-01')], 'homeEvent.count': 1 });
  const last = await getItemCardHistory('u1', 'p1', 'i1', 'OWNER', first.next);
  assert.deepEqual([last.more, last.next], [0, null]);
  for (const bad of ['', 'x', '12_', '_a', `9${'9'.repeat(20)}_a`, '999999999999999_a', "1_a' OR 1"]) {
    await assert.rejects(getItemCardHistory('u1', 'p1', 'i1', 'OWNER', bad), (error) => error.statusCode === 400 && error.code === 'INVALID_HISTORY_CURSOR', bad);
  }
  withReads(t, { 'inventoryItem.findFirst': null });
  await assert.rejects(getItemCardHistory('u1', 'p1', 'other-home-item', 'OWNER', first.next), (error) => error.statusCode === 404);
});

test('someone who can only look is offered no change', async (t) => {
  withReads(t);
  const viewer = (await getItemCard('u1', 'p1', 'i1', 'VIEWER', now)).asks;
  assert.deepEqual([viewer.edit, viewer.documents, viewer.warranty], [null, null, null]);
  const editor = (await getItemCard('u1', 'p1', 'i1', 'CONTRIBUTOR', now)).asks;
  assert.deepEqual([editor.edit, editor.documents, editor.warranty].map((a) => a.entityId), ['i1', 'i1', 'i1']);
});

test('repair-or-replace is offered only where Ask can answer it, and heating and cooling shows no general advice', async (t) => {
  const calls = withReads(t, { 'inventoryItem.findFirst': { ...baseItem, name: 'Furnace', category: 'HVAC' } });
  const card = await getItemCard('u1', 'p1', 'i1', 'OWNER', now);
  assert.equal(card.asks.repairOrReplace.message, 'Should I repair or replace Furnace?');
  assert.deepEqual([card.advice, calls['replaceRepairAnalysis.findFirst']], [null, undefined]);
  withReads(t, { 'inventoryItem.findFirst': { ...baseItem, name: 'Sofa', category: 'FURNITURE' } });
  assert.equal((await getItemCard('u1', 'p1', 'i1', 'OWNER', now)).asks.repairOrReplace, null);
});

test('an item of another home, or a deleted one, is not found', async (t) => {
  withReads(t, { 'inventoryItem.findFirst': null });
  await assert.rejects(getItemCard('u1', 'p1', 'i1', 'OWNER', now), (error) => error.statusCode === 404 && error.code === 'ITEM_NOT_FOUND');
});

test('age needs a purchase date, never an install date, and a recorded end of life wins', () => {
  const item = { name: 'Dishwasher', category: 'APPLIANCE' };
  assert.equal(lifeOf({ ...item, installedOn: at('2010-01-01') }, now, 'UTC'), null);
  const usual = lifeOf({ ...item, purchasedOn: at('2017-03-04') }, now, 'UTC');
  assert.equal(usual.text, 'About 9 years old. This kind usually lasts about 10 years.');
  assert.ok(usual.share > 0.95 && usual.share < 1 && !usual.past);
  assert.deepEqual(lifeOf({ ...item, purchasedOn: at('2017-03-04'), expectedExpiryDate: at('2025-01-01') }, now, 'UTC'), { text: 'About 9 years old. Past its expected life (Jan 1, 2025).', past: true, share: 1 });
  assert.deepEqual(lifeOf({ ...item, expectedExpiryDate: at('2030-01-01') }, now, 'UTC'), { text: 'Expected to last until about Jan 1, 2030.', past: false, share: null });
});

test('warranty dates in words', () => {
  const record = { startDate: at('2027-02-01'), expiryDate: at('2028-02-01') };
  assert.deepEqual(['ACTIVE', 'EXPIRED', 'STARTS_LATER', 'NEEDS_REVIEW'].map((s) => warrantyTiming(s, record, 'UTC')), ['Until Feb 1, 2028', 'Ended Feb 1, 2028', 'Starts Feb 1, 2027', 'Its dates need a look']);
});

test('saving for the next one is offered from the middle of its life, about this exact item, to a viewer too', async (t) => {
  const save = async (over) => { withReads(t, { 'inventoryItem.findFirst': { ...baseItem, ...over } }); return (await getItemCard('u1', 'p1', 'i1', 'VIEWER', now)).asks.save; };
  assert.deepEqual(await save({}), { label: 'How much should I save?', message: 'How much should I save to replace my Dishwasher?', operationId: 'CAPITAL_ITEM_FUNDING_GOAL', entityType: 'INVENTORY_ITEM', entityId: 'i1' });
  assert.ok(await save({ expectedExpiryDate: at('2025-01-01') }), 'past its life');
  assert.equal(await save({ purchasedOn: at('2025-06-01') }), null, 'nearly new');
  assert.equal(await save({ purchasedOn: null }), null, 'age not known');
});

test('the route checks sign-in, then access to the home', () => {
  for (const path of ['card', 'card/history']) {
    const layer = router.stack.find((l) => l.route?.path === `/properties/:propertyId/inventory/items/:itemId/${path}`);
    assert.deepEqual(layer.route.stack.slice(0, 2).map((s) => s.handle), [authenticate, propertyAuthMiddleware], path);
  }
});
