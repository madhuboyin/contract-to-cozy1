'use strict';
// Rooms & Inventory prompt library, full production re-run 2026-12-17 (FRD 1.620): RI-50 linked Home Records in the item-delete review,
// RI-14/RI-30 rename of a room that is not recorded, RI-37 typed add of a room the home already has, RI-16 the empty material answer's add
// action, RI-26/RI-27 headlines that answer the question.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const featureContext = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
const { InventoryService } = require('../../src/services/inventory.service.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { roomRenameKindMatches, seedWithExistingTypedRoom } = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
const { roomCreateSeedFromMessage } = require('../../src/services/ask/support/roomCreateSeed.ts');
const { itemDeleteDisclosure, inventoryDeleteResult, confirmInventoryDelete } = require('../../src/services/ask/handlers/inventoryDeleteCommands.handler.ts');
const { materialSpecsFromView } = require('../../src/services/ask/handlers/materialSpecs.handler.ts');

const OWNER = { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } };

async function withPrisma(models, run) {
  const saved = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model in models) return models[model];
    if (model === 'askExecution') return { findFirst: async () => null };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  try { return await run(); } finally { prismaModule.prisma = saved.prisma; propertyAccess.resolvePropertyAccess = saved.access; }
}

// ---- RI-14 / RI-30: a rename that names a room this home has not recorded ----
const at = new Date('2026-09-01');
const ROOMS = [
  { id: 'r-kitchen', name: 'Kitchen', type: 'KITCHEN', floorLevel: 0, updatedAt: at },
  { id: 'r-master', name: 'Master Bedroom', type: 'BEDROOM', floorLevel: 1, updatedAt: at },
  { id: 'r-nursery', name: 'Nursery', type: 'BEDROOM', floorLevel: 1, updatedAt: at },
  { id: 'r-basement', name: 'Basement', type: 'BASEMENT', floorLevel: -1, updatedAt: at },
];
const roomModels = (rooms = ROOMS) => ({ inventoryRoom: { findMany: async () => rooms, count: async () => rooms.length } });
const rename = (message) => capabilityInvoke('ROOM_RENAME', { userId: 'u1', propertyId: 'p1', message }, OWNER);
const rowIds = (result) => result.blocks[0].sections[0].items.map((item) => item.id);

test('RI-14/RI-30: a qualified room reference matches only rooms that carry the qualifier', () => {
  assert.deepEqual(roomRenameKindMatches('Rename the guest bedroom', ROOMS), []);
  assert.deepEqual(roomRenameKindMatches('the spare bedroom', ROOMS), []);
  assert.deepEqual(roomRenameKindMatches('Rename the bedroom', ROOMS).map((room) => room.id), ['r-master', 'r-nursery']);
  assert.deepEqual(roomRenameKindMatches('Rename my master bedroom', ROOMS).map((room) => room.id), ['r-master']);
  assert.deepEqual(roomRenameKindMatches('Rename the bedrooms', ROOMS).map((room) => room.id), ['r-master', 'r-nursery']);
});

test('RI-14: "Rename the guest bedroom to Nursery" says the guest bedroom is not recorded and never offers Nursery -> Nursery', async () => {
  await withPrisma(roomModels(), async () => {
    const result = await rename('Rename the guest bedroom to Nursery.');
    assert.equal(result.status, 'NEEDS_ENTITY');
    const list = result.blocks[0];
    assert.doesNotMatch(list.description, /More than one room matches/);
    assert.match(list.description, /No room called “Guest bedroom” is recorded for this home, and Nursery is already one of your rooms/);
    assert.ok(!rowIds(result).includes('r-nursery'), 'the room that already has the new name is not offered');
    assert.deepEqual(rowIds(result), ['r-kitchen', 'r-master', 'r-basement']);
    assert.deepEqual(list.actions.map((action) => [action.id, action.label, action.message, action.operationId]),
      [['add-missing-room', 'Add Guest bedroom', 'Add a room called Guest bedroom', 'ROOM_CREATE']]);
    assert.ok(roomCreateSeedFromMessage(list.actions[0].message), 'the add action is in the room-create grammar');
    assert.equal(isAskActionApplicable({ action: list.actions[0], operationId: 'ROOM_RENAME', propertyId: 'p1', householdRole: 'OWNER', authoritativeSourceAvailable: true }), true);
  });
});

test('RI-30: "Call the spare bedroom Study from now on" offers the real rooms or adding Study', async () => {
  await withPrisma(roomModels(), async () => {
    const result = await rename('Call the spare bedroom Study from now on.');
    assert.equal(result.status, 'NEEDS_ENTITY');
    assert.match(result.blocks[0].description, /No room called “Spare bedroom” is recorded for this home\. Choose the room you meant, or add Study/);
    assert.deepEqual(rowIds(result), ['r-kitchen', 'r-master', 'r-nursery', 'r-basement']);
    assert.equal(result.blocks[0].actions[0].label, 'Add Study');
  });
});

test('RI-15 unchanged: "Rename the bedroom." still offers the two bedrooms, with no add action', async () => {
  await withPrisma(roomModels(), async () => {
    const result = await rename('Rename the bedroom.');
    assert.match(result.blocks[0].description, /More than one room matches/);
    assert.deepEqual(rowIds(result), ['r-master', 'r-nursery']);
    assert.deepEqual(result.blocks[0].actions, []);
  });
});

// ---- RI-37: "Add a basement room." when Basement exists ----
test('RI-37: a type-only add of a room the home already has shows the duplicate notice up front, with name and type filled in', async () => {
  const models = { ...roomModels(), property: { findUnique: async () => null } };
  await withPrisma(models, async () => {
    assert.deepEqual(await seedWithExistingTypedRoom('p1', { type: 'BASEMENT', floorLevel: -1 }), { type: 'BASEMENT', floorLevel: -1, name: 'Basement' });
    assert.deepEqual(await seedWithExistingTypedRoom('p1', { type: 'GARAGE' }), { type: 'GARAGE' }, 'nothing is invented for a type the home lacks');
    assert.deepEqual(await seedWithExistingTypedRoom('p1', {}), {});
    const result = await capabilityInvoke('ROOM_CREATE', { userId: 'u1', propertyId: 'p1', message: 'Add a basement room.' }, OWNER);
    assert.equal(result.status, 'NEEDS_CONTEXT');
    assert.equal(result.blocks[0].id, 'room-create-name-used');
    assert.equal(result.blocks[0].title, 'This home already has a room named "Basement"');
    assert.deepEqual(result.captureRequests[0].currentAnswer, { type: 'BASEMENT', name: 'Basement', floorLevel: '-1' });
  });
  // A basement recorded under another name is still the home's basement.
  await withPrisma({ ...roomModels([{ id: 'r-cellar', name: 'Cellar', type: 'OTHER', floorLevel: -1, updatedAt: at }]), property: { findUnique: async () => null } }, async () => {
    assert.equal((await seedWithExistingTypedRoom('p1', { type: 'BASEMENT', floorLevel: -1 })).name, 'Cellar');
  });
});

// ---- RI-50: the item-delete review discloses Home Records links ----
const furnace = (counts = {}) => ({
  id: 'i-furnace', name: 'Basement furnace', category: 'HVAC', updatedAt: at, room: { name: 'Basement' },
  _count: { documents: 0, linkedWarranties: 0, homeEvents: 0, maintenanceTasks: 0, coverageAnalyses: 0, replaceRepairAnalyses: 0, warrantyApplicabilities: 0, ...counts },
});

test('RI-50: a manual linked from Home Records is disclosed; "None" only when nothing at all is linked', () => {
  const linked = itemDeleteDisclosure({ documents: 0, homeRecords: 1 });
  assert.deepEqual(linked.fields, [{ label: 'Home records', value: '1 linked record — kept in your home records, unlinked from this item' }]);
  assert.doesNotMatch(linked.description, /No other records are affected/);
  const none = itemDeleteDisclosure({ documents: 0, homeRecords: 0 });
  assert.deepEqual(none.fields, [{ label: 'Linked records', value: 'None' }]);
  assert.match(none.description, /No other records are affected/);
});

test('RI-50: the delete review counts this home\'s live record links, and a link added while it is open is a context conflict', async () => {
  let linkCount = 1;
  const countCalls = [];
  const models = {
    inventoryItem: { findFirst: async () => furnace() },
    propertyRecordLink: { count: async (args) => { countCalls.push(args); return linkCount; } },
  };
  await withPrisma(models, async () => {
    const review = await inventoryDeleteResult('u1', 'p1', { entityId: 'i-furnace' });
    assert.equal(review.status, 'NEEDS_CONFIRMATION');
    assert.deepEqual(review.confirmation.fields, [
      { label: 'Item', value: 'Basement furnace' }, { label: 'Room', value: 'Basement' },
      { label: 'Home records', value: '1 linked record — kept in your home records, unlinked from this item' },
    ]);
    assert.doesNotMatch(review.confirmation.description, /No other records are affected/);
    assert.deepEqual(countCalls[0].where, { entityType: 'INVENTORY_ITEM', entityId: 'i-furnace', record: { propertyId: 'p1', lifecycleStatus: { not: 'TRASHED' } } });
    linkCount = 2;
    await assert.rejects(
      confirmInventoryDelete({ userId: 'u1', execution: { id: 'e1', propertyId: 'p1' }, parameters: review.parameters }),
      (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT',
    );
  });
});

test('RI-50: deleting an item removes its Home Records links (the records stay) in the same transaction', async () => {
  const calls = [];
  const tx = {
    document: { updateMany: async (args) => { calls.push(['document.updateMany', args.where]); } },
    propertyRecordLink: { deleteMany: async (args) => { calls.push(['propertyRecordLink.deleteMany', args.where]); } },
    inventoryItem: { delete: async (args) => { calls.push(['inventoryItem.delete', args.where]); } },
    $executeRaw: async () => 0, $queryRaw: async () => [],
  };
  const txProxy = new Proxy(tx, { get(target, key) { return key in target ? target[key] : new Proxy({}, { get: () => async () => ({}) }); } });
  const models = {
    inventoryItem: { findFirst: async () => ({ id: 'i-furnace' }) },
    $transaction: async (fn) => fn(txProxy),
  };
  const queue = require('../../src/services/JobQueue.service.ts');
  const JobQueue = queue.default ?? queue;
  const savedEnqueue = JobQueue.enqueueHomeDigitalTwinRefresh;
  JobQueue.enqueueHomeDigitalTwinRefresh = async () => undefined;
  try {
    // The property-change emission after the delete is outside this check; a stub tx cannot satisfy it, so only the writes before it are asserted.
    await withPrisma(models, async () => { await new InventoryService().deleteItem('p1', 'i-furnace').catch(() => undefined); });
  } finally { JobQueue.enqueueHomeDigitalTwinRefresh = savedEnqueue; }
  const names = calls.map(([name]) => name);
  assert.ok(names.indexOf('propertyRecordLink.deleteMany') >= 0 && names.indexOf('propertyRecordLink.deleteMany') < names.indexOf('inventoryItem.delete'));
  assert.deepEqual(calls.find(([name]) => name === 'propertyRecordLink.deleteMany')[1], { entityType: 'INVENTORY_ITEM', entityId: 'i-furnace', record: { propertyId: 'p1' } });
});

// ---- RI-16: the empty material answer leads with the add action it mentions ----
test('RI-16: "What paint color is recorded for the living room?" leads with Add a material and names the room', () => {
  const result = materialSpecsFromView({ specs: [], hasMore: false }, 'p1', true, [], new Date(), { term: 'paint', category: true, room: 'living room' });
  const summary = result.blocks[0];
  assert.equal(summary.title, 'No paint recorded for the living room yet');
  assert.doesNotMatch(summary.body, /below/);
  assert.equal(summary.actions[0].id, 'add-material-spec', 'the calm answer shows only the first action');
  const viewer = materialSpecsFromView({ specs: [], hasMore: false }, 'p1', false, [], new Date(), { term: 'paint', category: true });
  assert.deepEqual(viewer.blocks[0].actions.map((action) => action.id), ['material-specs-show-all']);
  assert.doesNotMatch(viewer.blocks[0].body, /add/i);
});

// ---- RI-26 / RI-27: the headline answers the question ----
const item = (id, name, roomName) => ({
  id, name, category: 'APPLIANCE', assetType: null, brand: 'Acme', model: 'X1', manufacturer: null, modelNumber: null, serialNo: 'S1', serialNumber: null,
  purchasedOn: new Date('2020-01-01'), documents: [], linkedWarranties: [], insurancePolicyId: null, coverageEvidenceStatus: 'UNKNOWN',
  expectedExpiryDate: null, room: roomName ? { name: roomName } : null, roomId: roomName ? `room-${roomName}` : null, tags: [], updatedAt: at, condition: 'GOOD', notes: null, isVerified: true,
  sourceType: 'USER_ADDED', verificationSource: null,
});

test('RI-26/RI-27: location and already-listed questions are answered in the headline', async () => {
  const saved = { list: InventoryService.prototype.listItems, ctx: featureContext.evaluateFeatureContext };
  InventoryService.prototype.listItems = async () => [item('fridge', 'Refrigerator', 'Kitchen'), item('dish', 'Dishwasher', 'Kitchen'), item('roof', 'Roof', null)];
  featureContext.evaluateFeatureContext = async () => ({ contextVersion: 'v1', requirements: [] });
  try {
    await withPrisma({ inventoryRoom: { findMany: async () => [{ name: 'Kitchen' }] }, propertyRecordLink: { findMany: async () => [] } }, async () => {
      const where = await capabilityInvoke('INVENTORY_LOOKUP', { userId: 'u1', propertyId: 'p1', message: "Where'd we put the fridge?" }, OWNER);
      assert.equal(where.blocks[0].title, 'Refrigerator is in the Kitchen');
      const listed = await capabilityInvoke('INVENTORY_LOOKUP', { userId: 'u1', propertyId: 'p1', message: 'Do we already have a dishwasher listed in the kitchen?' }, OWNER);
      assert.equal(listed.blocks[0].title, 'Yes — Dishwasher is recorded in the Kitchen');
    });
  } finally { InventoryService.prototype.listItems = saved.list; featureContext.evaluateFeatureContext = saved.ctx; }
});
