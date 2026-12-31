// Rooms and Inventory enrichment review (2026-12-15): RI-05, RI-38, RI-47, RI-50 and the list's collection descriptor.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const prismaModule = require('../../src/lib/prisma.ts');
const { InventoryService } = require('../../src/services/inventory.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const featureContext = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
const { itemDeleteDisclosure, roomDeleteResult } = require('../../src/services/ask/handlers/inventoryDeleteCommands.handler.ts');

const item = (id, name, roomName, overrides = {}) => ({
  id, name, category: 'APPLIANCE', assetType: null, brand: 'Acme', model: 'X1', manufacturer: null, modelNumber: null, serialNo: 'S1', serialNumber: null,
  purchasedOn: new Date('2020-01-01'), documents: [{ id: 'd' }], linkedWarranties: [{ id: 'w1' }], itemWarrantyId: 'w1', insurancePolicyId: null, coverageEvidenceStatus: 'UNKNOWN',
  expectedExpiryDate: null, room: roomName ? { name: roomName } : null, roomId: roomName ? `room-${roomName}` : null, tags: [], updatedAt: new Date('2026-09-01'), condition: 'GOOD', notes: null, isVerified: true,
  sourceType: 'USER_ADDED', verificationSource: null, ...overrides,
});

async function withInventory(items, run, models = {}) {
  const saved = { prisma: prismaModule.prisma, list: InventoryService.prototype.listItems, access: propertyAccess.resolvePropertyAccess, ctx: featureContext.evaluateFeatureContext };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (models[model]) return models[model];
    if (model === 'askExecution') return { findFirst: async () => null };
    if (model === 'propertyRecordLink') return { findMany: async () => [] };
    if (model === 'inventoryRoom') return { findMany: async () => [{ name: 'Kitchen' }] };
    if (model === 'homeEvent') return { findMany: async () => [] };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  InventoryService.prototype.listItems = async () => items;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  featureContext.evaluateFeatureContext = async () => ({ contextVersion: 'v1', requirements: [] });
  try { return await run(); } finally { prismaModule.prisma = saved.prisma; InventoryService.prototype.listItems = saved.list; propertyAccess.resolvePropertyAccess = saved.access; featureContext.evaluateFeatureContext = saved.ctx; }
}
const lookup = (message) => capabilityInvoke('INVENTORY_LOOKUP', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });
const rowsOf = (result) => result.blocks.find((block) => block.id === 'inventory-results').sections.flatMap((section) => section.items);

test('collection descriptor: the inventory list itself carries total and delivered counts', async () => {
  await withInventory([item('fridge', 'Refrigerator', 'Kitchen'), item('dish', 'Dishwasher', 'Kitchen'), item('roof', 'Roof', null, { category: 'ROOF_EXTERIOR' })], async () => {
    const result = await lookup('Show my home inventory.');
    const list = result.blocks.find((block) => block.id === 'inventory-results');
    assert.ok(list.collection, 'the GROUPED_LIST has a collection descriptor');
    assert.equal(list.collection.sourceTotal ?? list.collection.total, 3);
    assert.equal(result.blocks[0].collection, undefined, 'the summary does not get it');
  });
});

test('rows show room and category together; an item with no room keeps the category first', async () => {
  await withInventory([item('dish', 'Dishwasher', 'Kitchen'), item('roof', 'Roof', null, { category: 'ROOF_EXTERIOR' })], async () => {
    const rows = rowsOf(await lookup('Show my home inventory.'));
    const dish = rows.find((row) => row.id === 'dish');
    assert.equal(dish.meta[0], 'Kitchen', 'room stays first (room grouping reads meta[0])');
    assert.equal(dish.meta[1], 'Appliance');
    assert.equal(rows.find((row) => row.id === 'roof').meta[0], 'Roof & exterior');
  });
});

test('RI-47: rows in a warranty-filtered list say why they matched', async () => {
  const items = [item('dish', 'Dishwasher', 'Kitchen', { linkedWarranties: [], itemWarrantyId: null }), item('fridge', 'Refrigerator', 'Kitchen')];
  await withInventory(items, async () => {
    const without = rowsOf(await lookup('Show appliances without warranties, oldest first.'));
    assert.deepEqual(without.map((row) => row.id), ['dish']);
    assert.ok(without[0].meta.includes('No warranty linked'));
    const withWarranty = rowsOf(await lookup('Which items have a warranty?'));
    assert.deepEqual(withWarranty.map((row) => row.id), ['fridge']);
    assert.ok(withWarranty[0].meta.includes('Warranty linked'));
  });
});

test('RI-05: an exact-item answer names the missing fields in the answer itself', async () => {
  await withInventory([item('furnace', 'Basement furnace', 'Basement', { brand: null, model: null, purchasedOn: null })], async () => {
    const result = await lookup('What do you know about my basement furnace?');
    assert.match(result.blocks[0].title, /Basement furnace/);
    assert.match(result.blocks[0].body, /^Not recorded yet: [^.]+\./);
    assert.doesNotMatch(result.blocks[0].body, /important details? (?:is|are) still missing/);
  });
});

test('RI-50: the item delete review names every linked record and what deleting does to it', () => {
  const full = itemDeleteDisclosure({ documents: 2, linkedWarranties: 1, homeEvents: 3, maintenanceTasks: 1, coverageAnalyses: 1, replaceRepairAnalyses: 1, warrantyApplicabilities: 0 });
  const byLabel = Object.fromEntries(full.fields.map((field) => [field.label, field.value]));
  assert.equal(byLabel['Linked documents'], '2, kept in Home Records and unlinked');
  assert.equal(byLabel.Warranties, '1 warranty, kept and unlinked from this item');
  assert.equal(byLabel['Home Timeline history'], '3 events, kept on the timeline and unlinked');
  assert.equal(byLabel['Maintenance tasks'], '1 task, kept and unlinked');
  assert.equal(byLabel['Saved analyses'], '2 coverage or repair-or-replace analyses, deleted with the item');
  assert.match(full.description, /deleted with it/);
  assert.match(full.description, /saved for this item are deleted with it, and results for the whole home will update/);
  const bare = itemDeleteDisclosure({ documents: 0 });
  assert.ok(bare.fields.every((field) => field.value === 'None'));
  assert.match(bare.description, /Nothing else is linked to it/);
});

test('RI-50: confirmation is bound to the disclosed relationship snapshot', async () => {
  const handler = require('../../src/services/ask/handlers/inventoryDeleteCommands.handler.ts');
  const base = { id: 'item-1', name: 'Furnace', category: 'HVAC', updatedAt: new Date('2026-09-01'), room: { name: 'Basement' }, _count: { documents: 1, linkedWarranties: 0, homeEvents: 0, maintenanceTasks: 0, coverageAnalyses: 0, replaceRepairAnalyses: 0, warrantyApplicabilities: 0 } };
  const savedPrisma = prismaModule.prisma;
  const savedAccess = propertyAccess.resolvePropertyAccess;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  try {
    prismaModule.prisma = { inventoryItem: { findFirst: async () => base }, propertyRecordLink: { count: async () => 0 } };
    const review = await handler.inventoryDeleteResult('u1', 'p1', { entityId: 'item-1' });
    prismaModule.prisma = { inventoryItem: { findFirst: async () => ({ ...base, _count: { ...base._count, linkedWarranties: 1 } }) }, propertyRecordLink: { count: async () => 0 } };
    await assert.rejects(() => handler.confirmInventoryDelete({
      userId: 'u1', execution: { id: 'exec-1', userId: 'u1', propertyId: 'p1', operationId: 'INVENTORY_DELETE' }, parameters: review.parameters, access: { role: 'OWNER' }, command: {},
    }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT' && /linked records changed/.test(error.message));
  } finally { prismaModule.prisma = savedPrisma; propertyAccess.resolvePropertyAccess = savedAccess; }
});

test('RI-38: a room that still holds items is refused, naming them; an empty room gets the delete review', async () => {
  const room = (items) => ({ id: 'room-1', name: 'Garage', type: 'GARAGE', floorLevel: 0, updatedAt: new Date('2026-09-01'), _count: { items } });
  const savedResolve = propertyAccess.resolvePropertyAccess;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  const saved = prismaModule.prisma;
  try {
    prismaModule.prisma = { inventoryRoom: { findFirst: async () => room(2) }, inventoryItem: { findMany: async () => [{ name: 'Freezer' }, { name: 'Workbench' }] } };
    const refused = await roomDeleteResult('u1', 'p1', { entityId: 'room-1' });
    assert.equal(refused.status, 'NOT_APPLICABLE');
    assert.equal(refused.reasonCode, 'ROOM_DELETE_HAS_ITEMS');
    assert.equal(refused.confirmation, undefined, 'no delete review is offered');
    assert.equal(refused.blocks[0].title, 'Garage still has 2 items');
    assert.match(refused.blocks[0].body, /\(Freezer, Workbench\).*Nothing changed\./);
    prismaModule.prisma = { inventoryRoom: { findFirst: async () => room(0) } };
    const review = await roomDeleteResult('u1', 'p1', { entityId: 'room-1' });
    assert.equal(review.status, 'NEEDS_CONFIRMATION');
    assert.ok(review.confirmation.fields.some((field) => field.label === 'Items in the room' && field.value === 'None'));
  } finally { prismaModule.prisma = saved; propertyAccess.resolvePropertyAccess = savedResolve; }
});

test('RI-38: the shared service refuses a populated room (so the Home Inventory page agrees) and never unassigns items', async () => {
  const saved = prismaModule.prisma;
  const writes = [];
  try {
    const database = (items) => ({ inventoryRoom: { findFirst: async () => ({ id: 'room-1', name: 'Garage', _count: { items } }), delete: async () => writes.push('delete') } });
    prismaModule.prisma = { $transaction: async (operation, options) => { assert.equal(options.isolationLevel, 'Serializable'); return operation(database(1)); } };
    await assert.rejects(() => new InventoryService().deleteRoom('p1', 'room-1'), (error) => error.statusCode === 409 || error.status === 409);
    assert.deepEqual(writes, []);
    prismaModule.prisma = { $transaction: async (operation, options) => { assert.equal(options.isolationLevel, 'Serializable'); return operation(database(0)); } };
    await new InventoryService().deleteRoom('p1', 'room-1');
    assert.deepEqual(writes, ['delete']);
  } finally { prismaModule.prisma = saved; }
});
