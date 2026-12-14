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
  const items = [reviewItem('roof', { roomName: null, itemCategory: 'ROOF_EXTERIOR' }), reviewItem('dish'), reviewItem('heater', { roomName: null, itemCategory: 'PLUMBING', group: 'COVERAGE_UNCLEAR' })];
  await withCoverage(items, async (calls) => {
    const result = await ask('Which items in each room are missing coverage?');
    assert.equal(calls[0].includeAllIncomplete, false);
    const sections = result.blocks.find((block) => block.id === 'coverage-groups').sections;
    assert.deepEqual(sections.map((section) => section.title), ['Kitchen', 'Whole home']);
    const roof = sections[1].items.find((item) => item.id === 'roof');
    assert.equal(roof.meta[0], 'Roof exterior');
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
  await withInventory(['Kitchen', 'Guest bedroom'], async (roomQueries) => {
    const result = await lookup('Show everything in the kitchen.');
    assert.equal(roomQueries.length, 0, 'a room that holds items needs no room query');
    const rows = result.blocks.flatMap((block) => (block.sections ?? []).flatMap((section) => section.items.map((item) => item.id)));
    assert.deepEqual(rows.sort(), ['dish', 'fridge']);
  });
});
