// Browser run 2026-12-14 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-14_ROOMS_INVENTORY.md): rooms and inventory defects found on prod.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { repairReplaceQueryNoun, isGenericRepairReplaceNoun } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

test('CD-07: "repair or replace my appliance" is the generic noun, not "or appliance"', () => {
  assert.equal(repairReplaceQueryNoun('Should I repair or replace my appliance?'), 'appliance');
  assert.equal(isGenericRepairReplaceNoun(repairReplaceQueryNoun('Should I repair or replace my appliance?')), true);
  assert.equal(repairReplaceQueryNoun('Should I fix or replace the dehumidifier?'), 'dehumidifier');
  assert.equal(isGenericRepairReplaceNoun(repairReplaceQueryNoun('Should I repair or replace my dishwasher?')), false);
});

// ---- coverage review: RI-17 (incomplete coverage information) and RI-18 (grouping by room) ----
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const gapService = require('../../src/services/coverageGap.service.ts');
const featureContext = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { INCOMPLETE_COVERAGE_PATTERN } = require('../../src/services/ask/handlers/coverage.handler.ts');

const reviewItem = (id, overrides = {}) => ({
  inventoryItemId: id, itemName: `Item ${id}`, group: 'NO_COVERAGE', detail: 'No policy or warranty is linked.', roomName: 'Kitchen', itemCategory: 'APPLIANCE',
  exposureCents: 120000, currency: 'USD', replacementValueSource: 'RECORDED', expiryDate: null, coverageSources: [], missingContext: [],
  responsibilityScope: 'OWNER', propertyId: 'p1', updatedAt: new Date('2026-09-01T12:00:00.000Z'), ...overrides,
});
async function withCoverage(items, run) {
  const saved = { gaps: gapService.getCoverageReviewItems, ctx: featureContext.evaluateFeatureContext, access: propertyAccess.resolvePropertyAccess };
  const calls = [];
  gapService.getCoverageReviewItems = async (propertyId, options) => { calls.push(options ?? {}); return items; };
  featureContext.evaluateFeatureContext = async () => ({ requirements: [], contextVersion: 'v1' });
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  try { return await run(calls); } finally { Object.assign(gapService, { getCoverageReviewItems: saved.gaps }); featureContext.evaluateFeatureContext = saved.ctx; propertyAccess.resolvePropertyAccess = saved.access; }
}
const ask = (message) => capabilityInvoke('COVERAGE_GAPS', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });

test('RI-17: incomplete coverage information lists the unclear items in the room, never the confirmed gaps', async () => {
  const items = [reviewItem('dish'), reviewItem('fridge', { group: 'EXPIRED' }), reviewItem('oven', { group: 'COVERAGE_UNCLEAR', exposureCents: null }), reviewItem('washer', { group: 'COVERAGE_UNCLEAR', roomName: 'Laundry' })];
  await withCoverage(items, async (calls) => {
    const result = await ask('Which kitchen items have incomplete coverage information?');
    assert.equal(calls[0].includeAllIncomplete, true, 'items below the materiality threshold are kept when incomplete');
    const rows = result.blocks.find((block) => block.id === 'coverage-groups').sections.flatMap((section) => section.items.map((item) => item.id));
    assert.deepEqual(rows, ['oven']);
    assert.equal(result.blocks[0].title, '1 item has incomplete coverage information in the Kitchen');
  });
  for (const m of ['Which items have unclear coverage?', 'Where is my coverage information incomplete?', 'Which items have missing coverage info?']) assert.ok(INCOMPLETE_COVERAGE_PATTERN.test(m), m);
  for (const m of ['Which items are missing coverage?', 'Which items in each room are missing coverage?', 'Which warranties expire soon?']) assert.equal(INCOMPLETE_COVERAGE_PATTERN.test(m), false, m);
});

test('RI-18: per-room grouping calls an item with no room "Whole home", lists it last, and capitalises categories', async () => {
  const items = [reviewItem('roof', { roomName: null, itemCategory: 'ROOF_EXTERIOR' }), reviewItem('dish'), reviewItem('heater', { roomName: null, itemCategory: 'PLUMBING', group: 'COVERAGE_UNCLEAR' }), reviewItem('furnace', { roomName: null, itemCategory: 'HVAC' })];
  await withCoverage(items, async (calls) => {
    const result = await ask('Which items in each room are missing coverage?');
    assert.equal(calls[0].includeAllIncomplete, false);
    const sections = result.blocks.find((block) => block.id === 'coverage-groups').sections;
    assert.deepEqual(sections.map((section) => section.title), ['Kitchen', 'Whole home']);
    assert.equal(result.blocks[0].title, '3 items have no current coverage recorded, and 1 needs details');
    const roof = sections[1].items.find((item) => item.id === 'roof');
    assert.equal(roof.meta[0], 'Roof exterior');
    assert.equal(sections[1].items.find((item) => item.id === 'heater').meta[0], 'Plumbing');
    assert.equal(sections[1].items.find((item) => item.id === 'furnace').meta[0], 'HVAC');
  });
});

test('RI-18: unclear items remain visible when there are no confirmed gaps', async () => {
  const items = [reviewItem('heater', { group: 'COVERAGE_UNCLEAR', roomName: null }), reviewItem('dish', { group: 'COVERAGE_UNCLEAR' })];
  await withCoverage(items, async () => {
    const result = await ask('Which items in each room are missing coverage?');
    assert.equal(result.blocks[0].title, 'No confirmed coverage gaps; 2 items need a coverage check');
    const list = result.blocks.find((block) => block.id === 'coverage-groups');
    assert.deepEqual(list.sections.map((section) => section.title), ['Kitchen', 'Whole home']);
    assert.match(list.description, /shown separately/i);
  });
});

// ---- RI-23: an empty recorded room is an honest empty-room answer, not an item search ----
const prismaModule = require('../../src/lib/prisma.ts');
const { InventoryService } = require('../../src/services/inventory.service.ts');
const inventoryItem = (id, name, roomName) => ({
  id, name, category: 'APPLIANCE', assetType: null, brand: 'Acme', model: 'X1', manufacturer: null, modelNumber: null, serialNo: 'S1', serialNumber: null,
  purchasedOn: new Date('2020-01-01'), documents: [{ id: 'd' }], linkedWarranties: [{ id: 'w1' }], insurancePolicyId: null, coverageEvidenceStatus: 'UNKNOWN',
  expectedExpiryDate: null, room: roomName ? { name: roomName } : null, roomId: roomName ? `room-${roomName}` : null, tags: [], updatedAt: new Date('2026-09-01'), condition: 'GOOD', notes: null, isVerified: true,
  sourceType: 'USER_ADDED', verificationSource: null,
});
async function withInventory(rooms, run) {
  const saved = { prisma: prismaModule.prisma, list: InventoryService.prototype.listItems, access: propertyAccess.resolvePropertyAccess, ctx: featureContext.evaluateFeatureContext };
  const roomQueries = [];
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'askExecution') return { findFirst: async () => null };
    if (model === 'inventoryRoom') return { findMany: async (args) => { roomQueries.push(args); return rooms.map((name) => ({ name })); } };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  InventoryService.prototype.listItems = async () => [inventoryItem('fridge', 'Refrigerator', 'Kitchen'), inventoryItem('dish', 'Dishwasher', 'Kitchen'), inventoryItem('roof', 'Roof', null)];
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  featureContext.evaluateFeatureContext = async () => ({ contextVersion: 'v1', requirements: [] });
  try { return await run(roomQueries); } finally { prismaModule.prisma = saved.prisma; InventoryService.prototype.listItems = saved.list; propertyAccess.resolvePropertyAccess = saved.access; featureContext.evaluateFeatureContext = saved.ctx; }
}
const lookup = (message) => capabilityInvoke('INVENTORY_LOOKUP', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });

test('RI-23: "show everything in the guest bedroom" says the recorded room is empty', async () => {
  await withInventory(['Kitchen', 'Guest bedroom'], async (roomQueries) => {
    const result = await lookup('Show everything in the guest bedroom.');
    assert.equal(roomQueries.length, 1);
    assert.equal(result.reasonCode, 'INVENTORY_ROOM_EMPTY');
    assert.equal(result.blocks[0].title, 'Nothing is recorded in the Guest bedroom yet');
    assert.doesNotMatch(JSON.stringify(result), /Refrigerator|Dishwasher|Roof/);
  });
  await withInventory(['Kitchen'], async () => {
    const result = await lookup('Show everything in the garage.');
    assert.equal(result.reasonCode, 'INVENTORY_ROOM_EMPTY');
    assert.equal(result.blocks[0].title, 'There is no garage recorded for this home');
  });
  // Browser re-run 2026-12-15: the guest bedroom had been renamed, and "cellar" is the Basement.
  await withInventory(['Kitchen', 'Nursery'], async () => {
    const result = await lookup('Show everything in the guest bedroom.');
    assert.equal(result.reasonCode, 'INVENTORY_ROOM_EMPTY');
    assert.equal(result.blocks[0].title, 'There is no guest bedroom recorded for this home');
  });
  await withInventory(['Kitchen'], async () => {
    const saved = InventoryService.prototype.listItems;
    InventoryService.prototype.listItems = async () => [inventoryItem('furnace', 'Basement furnace', 'Basement'), inventoryItem('fridge', 'Refrigerator', 'Kitchen')];
    try {
      const result = await lookup("What's in the cellar?");
      const rows = result.blocks.flatMap((block) => (block.sections ?? []).flatMap((section) => section.items.map((item) => item.id)));
      assert.deepEqual(rows, ['furnace']);
    } finally { InventoryService.prototype.listItems = saved; }
  });
  await withInventory(['Kitchen', 'Guest bedroom'], async (roomQueries) => {
    const result = await lookup('Show everything in the kitchen.');
    assert.equal(roomQueries.length, 0, 'a room that holds items needs no room query');
    const rows = result.blocks.flatMap((block) => (block.sections ?? []).flatMap((section) => section.items.map((item) => item.id)));
    assert.deepEqual(rows.sort(), ['dish', 'fridge']);
  });
});

test('RI-05: a specific whole-home system stays visible when the requested room does not match', async () => {
  await withInventory(['Kitchen', 'Basement'], async () => {
    const saved = InventoryService.prototype.listItems;
    InventoryService.prototype.listItems = async () => [inventoryItem('furnace', 'HVAC Furnace', null), inventoryItem('fridge', 'Refrigerator', 'Kitchen')];
    try {
      const result = await lookup('What do you know about my basement furnace?');
      assert.equal(result.blocks[0].title, 'HVAC Furnace is recorded for the whole home, not in the Basement');
      assert.match(result.blocks[0].body, /saved location does not match Basement/i);
      const rows = result.blocks.flatMap((block) => (block.sections ?? []).flatMap((section) => section.items.map((item) => item.id)));
      assert.deepEqual(rows, ['furnace']);
    } finally { InventoryService.prototype.listItems = saved; }
  });
});

// ---- UH-03: a lookup on a home whose ownership stage is unknown carries no "general home guidance" notice ----
const { applyAskAudiencePresentation } = require('../../src/services/ask/askAudiencePresentation.ts');
test('UH-03: the unknown-stage notice is for guidance answers, not a room list', () => {
  const result = (reasonCode) => ({ status: 'ANSWERED', reasonCode, suggestions: [], blocks: [{ type: 'SUMMARY', id: 's', title: '1 room recorded', body: 'Kitchen.', tone: 'DEFAULT', actions: [] }] });
  const rooms = applyAskAudiencePresentation({ result: result('INVENTORY_ROOMS_LISTED'), operationId: 'INVENTORY_LOOKUP', householdRole: 'OWNER', journeyContext: null, propertyId: 'p1' });
  assert.doesNotMatch(JSON.stringify(rooms), /ownership stage has not been confirmed/);
  assert.equal(rooms.blocks.length, 1);
  const guidance = applyAskAudiencePresentation({ result: result('GROUNDED_GUIDANCE_ANSWERED'), operationId: 'GROUNDED_GUIDANCE', householdRole: 'OWNER', journeyContext: null, propertyId: 'p1' });
  assert.match(guidance.blocks[0].body, /ownership stage has not been confirmed/);
});

// ---- RI-07 / FU-01: a one-field question is answered as that filter and says so ----
const { inventoryWarrantyFilter } = require('../../src/services/ask/handlers/inventory.handler.ts');
test('RI-07 / FU-01: warranty and serial-number questions filter the inventory and state the filter', async () => {
  assert.equal(inventoryWarrantyFilter('Which of my appliances have warranties?'), 'WITH_WARRANTY');
  assert.equal(inventoryWarrantyFilter('Which items have no warranty?'), 'WITHOUT_WARRANTY');
  assert.equal(inventoryWarrantyFilter('Show my inventory'), null);
  const withWarranty = (id, name, warrantyId, serialNo = 'S1') => ({ ...inventoryItem(id, name, 'Kitchen'), itemWarrantyId: warrantyId, serialNo });
  const saved = InventoryService.prototype.listItems;
  await withInventory(['Kitchen'], async () => {
    InventoryService.prototype.listItems = async () => [withWarranty('fridge', 'Refrigerator', 'w1'), withWarranty('dish', 'Dishwasher', null, null), withWarranty('oven', 'Oven', null)];
    const rows = (result) => result.blocks.flatMap((block) => (block.sections ?? []).flatMap((section) => section.items.map((item) => item.id))).sort();
    const warranted = await lookup('Which of my appliances have warranties?');
    assert.deepEqual(rows(warranted), ['fridge']);
    assert.equal(warranted.blocks[0].headline, '1 appliance has a warranty linked.');
    const unwarranted = await lookup('Which items have no warranty?');
    assert.deepEqual(rows(unwarranted), ['dish', 'oven']);
    assert.equal(unwarranted.blocks[0].headline, '2 items have no warranty linked.');
    const noSerial = await lookup('Which items are missing a serial number?');
    assert.deepEqual(rows(noSerial), ['dish']);
    assert.equal(noSerial.blocks[0].headline, '1 item has no serial number recorded.');
  });
  InventoryService.prototype.listItems = saved;
});

// ---- RI-15: "Rename the bedroom" with two bedrooms offers those two, each with its own action ----
const { roomsOfNamedKind } = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
test('RI-15: a rename that names a room kind matching several rooms offers just those rooms to choose from', async () => {
  const rooms = [
    { id: 'room-kitchen-1', name: 'Kitchen', type: 'KITCHEN', floorLevel: 1, updatedAt: new Date('2026-09-01') },
    { id: 'room-guest-2', name: 'Guest bedroom', type: 'BEDROOM', floorLevel: 2, updatedAt: new Date('2026-09-01') },
    { id: 'room-primary-3', name: 'Primary suite', type: 'BEDROOM', floorLevel: 2, updatedAt: new Date('2026-09-01') },
    { id: 'room-office-4', name: 'Home Office', type: 'OFFICE', floorLevel: 1, updatedAt: new Date('2026-09-01') },
  ];
  assert.deepEqual(roomsOfNamedKind('Rename the bedroom.', rooms).map((room) => room.id), ['room-guest-2', 'room-primary-3']);
  assert.deepEqual(roomsOfNamedKind('Rename the office', rooms).map((room) => room.id), ['room-office-4']);
  const saved = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'inventoryRoom') return { findMany: async () => rooms, count: async () => rooms.length };
    if (model === 'askExecution') return { findFirst: async () => null };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  try {
    const result = await capabilityInvoke('ROOM_RENAME', { userId: 'u1', propertyId: 'p1', message: 'Rename the bedroom.' }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });
    assert.equal(result.status, 'NEEDS_ENTITY');
    const items = result.blocks[0].sections[0].items;
    assert.deepEqual(items.map((item) => item.id), ['room-guest-2', 'room-primary-3']);
    for (const item of items) { assert.equal(item.entityType, 'INVENTORY_ROOM'); assert.deepEqual(item.actions.map((action) => action.id), ['rename-room']); }
    const named = await capabilityInvoke('ROOM_RENAME', { userId: 'u1', propertyId: 'p1', message: 'Rename the guest bedroom to Nursery' }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });
    assert.equal(named.status, 'NEEDS_CONFIRMATION', 'a room named in full is still chosen directly');
  } finally { prismaModule.prisma = saved.prisma; propertyAccess.resolvePropertyAccess = saved.access; }
});

// ---- Re-run 2026-12-15: the slice read showed "Not recorded" condition for a fridge recorded as GOOD ----
const { inventoryConditionStateCode } = require('../../src/services/ask/semantic/slice/sliceExecutor.ts');
const { humanizePresentationToken } = require('../../src/services/ask/semantic/containment/presentationHumanizer.ts');
test('a stored inventory condition becomes a labelled row state; Unknown shows none', () => {
  assert.equal(humanizePresentationToken(inventoryConditionStateCode('GOOD')), 'good condition');
  assert.equal(humanizePresentationToken(inventoryConditionStateCode('NEW')), 'new condition');
  assert.equal(inventoryConditionStateCode('UNKNOWN'), undefined);
  assert.equal(inventoryConditionStateCode(null), undefined);
});

// ---- Review 2026-12-31: one item is still a list, and a room's own answer adds to that room ----
test('the whole inventory, or what a room holds, stays a list with a way to add when it has one item', async () => {
  await withInventory(['Kitchen', 'Guest bedroom'], async () => {
    const saved = InventoryService.prototype.listItems;
    InventoryService.prototype.listItems = async () => [inventoryItem('fridge', 'Refrigerator', 'Kitchen')];
    try {
      const listOf = async (message) => (await lookup(message)).blocks.find((block) => block.id === 'inventory-results');
      const all = await listOf('Show my home inventory');
      assert.deepEqual(all.actions.map((action) => [action.label, action.message]), [['Add an item', 'Add an item to my home inventory.']]);
      const room = await listOf('What is in the kitchen?');
      assert.deepEqual(room.actions.map((action) => action.message), ['Add an item to the Kitchen']);
      const one = await lookup('Show inventory item "Refrigerator"');
      assert.equal(one.blocks.find((block) => block.id === 'inventory-results').actions.length, 0, 'asking for one item still opens that item');
    } finally { InventoryService.prototype.listItems = saved; }
    const empty = await lookup('Show everything in the guest bedroom.');
    assert.ok(JSON.stringify(empty.blocks).includes('Add an item to the Guest bedroom'));
  });
});
