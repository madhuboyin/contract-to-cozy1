const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Home Intelligence FRD §15 Phase 5 remediation item (d) — pins the
// hardening of InventoryDraftService's confirmDraftToInventoryItem/
// bulkConfirm into the registered HI-DOC-003 promotion adapter: both are
// now transactional, carry durable OCR provenance (sourceOcrSessionId), and
// emit a PropertyChange (HI-DOC-005). Also pins the createDraftFromOcr fix:
// the OCR session id must land in the `sessionId` FK (-> InventoryOcrSession),
// not `scanSessionId` (a real, unrelated FK -> InventoryRoomScanSession).
// This service had zero prior test coverage.

let draftForFind = null;
let draftsForFindMany = [];
const itemCreateCalls = [];
const draftUpdateCalls = [];
const propertyChangeCalls = [];
const lifespanRecalcCalls = [];

const txMock = {
  inventoryItem: {
    findMany: async () => [],
    findUnique: async () => null,
    create: async (args) => {
      itemCreateCalls.push(args.data);
      return { id: `item-${itemCreateCalls.length}`, ...args.data };
    },
  },
  inventoryDraftItem: {
    update: async (args) => { draftUpdateCalls.push(args); return { id: args.where.id, ...args.data }; },
    findMany: async () => draftsForFindMany,
  },
};

const prismaMock = {
  inventoryDraftItem: {
    findFirst: async () => draftForFind,
  },
  $transaction: async (fn) => fn(txMock),
};

const prismaPath = require.resolve('../../src/lib/prisma.ts');
require.cache[prismaPath] = {
  id: prismaPath,
  filename: prismaPath,
  loaded: true,
  exports: { prisma: prismaMock },
};

const propertyChangePath = require.resolve('../../src/propertyChanges/propertyChange.service.ts');
require.cache[propertyChangePath] = {
  id: propertyChangePath,
  filename: propertyChangePath,
  loaded: true,
  exports: {
    emitPropertyChangeWithTransaction: async (_tx, input) => {
      propertyChangeCalls.push(input);
      return { change: { id: `change-${propertyChangeCalls.length}`, ...input }, deduped: false };
    },
  },
};

const oraclePath = require.resolve('../../src/services/applianceOracle.service.ts');
require.cache[oraclePath] = {
  id: oraclePath,
  filename: oraclePath,
  loaded: true,
  exports: {
    applianceOracleService: {
      recalculateLifespan: async (itemId) => { lifespanRecalcCalls.push(itemId); },
    },
  },
};

const { InventoryDraftService } = require('../../src/services/inventoryDraft.service.ts');
const service = new InventoryDraftService();

function draft(overrides = {}) {
  return {
    id: 'draft-1',
    propertyId: 'property-1',
    userId: 'user-1',
    sessionId: 'ocr-session-1',
    status: 'DRAFT',
    name: null,
    category: null,
    condition: null,
    brand: null,
    model: null,
    serialNo: null,
    manufacturer: 'Rheem',
    modelNumber: 'RH-100',
    serialNumber: 'SN-123',
    upc: null,
    sku: null,
    roomId: null,
    ...overrides,
  };
}

test('confirmDraftToInventoryItem creates the item, marks the draft CONFIRMED, and emits a PropertyChange in one transaction', async () => {
  draftForFind = draft();
  itemCreateCalls.length = 0;
  draftUpdateCalls.length = 0;
  propertyChangeCalls.length = 0;
  lifespanRecalcCalls.length = 0;

  const item = await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');

  assert.equal(itemCreateCalls.length, 1);
  assert.equal(itemCreateCalls[0].sourceOcrSessionId, 'ocr-session-1', 'durable OCR provenance must be set on the created item');
  assert.equal(itemCreateCalls[0].verificationSource, 'OCR_LABEL');
  assert.equal(draftUpdateCalls.length, 1);
  assert.equal(draftUpdateCalls[0].data.status, 'CONFIRMED');

  assert.equal(propertyChangeCalls.length, 1);
  const call = propertyChangeCalls[0];
  assert.equal(call.propertyId, 'property-1');
  assert.equal(call.sourceType, 'DOCUMENT');
  assert.equal(call.sourceEntityId, 'draft-1');
  assert.equal(call.changeType, 'SOURCE_LIFECYCLE_CHANGED');
  assert.deepEqual(call.changedFactKeys, ['inventory.items']);
  assert.ok(call.canonicalReferences.some((ref) => ref.entityType === 'INVENTORY_ITEM' && ref.entityId === item.id));

  assert.deepEqual(lifespanRecalcCalls, [item.id]);
});

test('confirmDraftToInventoryItem puts the item in the room chosen on the draft, as bulkConfirm does', async () => {
  draftForFind = draft({ roomId: 'room-b' });
  itemCreateCalls.length = 0;
  await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
  assert.equal(itemCreateCalls[0].roomId, 'room-b');
  draftForFind = draft();
  itemCreateCalls.length = 0;
  await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
  assert.equal(itemCreateCalls[0].roomId, null, 'no room chosen stays no room');
});

test('confirmDraftToInventoryItem rejects a draft that is not in DRAFT state, with no side effects', async () => {
  draftForFind = draft({ status: 'CONFIRMED' });
  itemCreateCalls.length = 0;
  propertyChangeCalls.length = 0;

  await assert.rejects(
    service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1'),
    (err) => err.code === 'DRAFT_NOT_CONFIRMABLE',
  );
  assert.equal(itemCreateCalls.length, 0);
  assert.equal(propertyChangeCalls.length, 0);
});

test('bulkConfirm brings every confirmed draft to the same provenance/PropertyChange parity as the single-confirm path', async () => {
  draftsForFindMany = [
    draft({ id: 'draft-a', sessionId: 'ocr-session-a', manufacturer: 'GE' }),
    draft({ id: 'draft-b', sessionId: 'ocr-session-b', manufacturer: 'LG' }),
  ];
  itemCreateCalls.length = 0;
  draftUpdateCalls.length = 0;
  propertyChangeCalls.length = 0;

  const result = await service.bulkConfirm('property-1', 'user-1', ['draft-a', 'draft-b']);

  assert.equal(result.created, 2);
  assert.equal(itemCreateCalls.length, 2);
  assert.deepEqual(itemCreateCalls.map((data) => data.sourceOcrSessionId), ['ocr-session-a', 'ocr-session-b']);
  assert.ok(itemCreateCalls.every((data) => data.verificationSource === 'OCR_LABEL' && data.isVerified === true));
  assert.equal(propertyChangeCalls.length, 2);
  assert.deepEqual(propertyChangeCalls.map((call) => call.sourceEntityId), ['draft-a', 'draft-b']);
});

// Pins the createDraftFromOcr fix directly: the OCR session id must be
// written to `sessionId` (FK -> InventoryOcrSession), never `scanSessionId`
// (FK -> the unrelated InventoryRoomScanSession) — the previous code wrote
// it to the wrong column, which a real Postgres FK constraint would reject.
test('createDraftFromOcr writes the OCR session id to sessionId, not scanSessionId', async () => {
  const createCalls = [];
  const draftPrismaPath = require.resolve('../../src/lib/prisma.ts');
  const originalExports = require.cache[draftPrismaPath].exports;
  require.cache[draftPrismaPath] = {
    id: draftPrismaPath,
    filename: draftPrismaPath,
    loaded: true,
    exports: {
      prisma: {
        ...originalExports.prisma,
        inventoryDraftItem: {
          ...originalExports.prisma.inventoryDraftItem,
          create: async (args) => { createCalls.push(args.data); return { id: 'draft-new', ...args.data }; },
        },
      },
    },
  };
  delete require.cache[require.resolve('../../src/services/inventoryDraft.service.ts')];
  const { InventoryDraftService: FreshService } = require('../../src/services/inventoryDraft.service.ts');
  const freshService = new FreshService();

  await freshService.createDraftFromOcr({
    propertyId: 'property-1',
    userId: 'user-1',
    ocrSessionId: 'ocr-session-xyz',
    manufacturer: 'Rheem',
  });

  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].sessionId, 'ocr-session-xyz');
  assert.equal(createCalls[0].scanSessionId, undefined, 'must not write the OCR session id into the unrelated scanSessionId FK');

  require.cache[draftPrismaPath] = { id: draftPrismaPath, filename: draftPrismaPath, loaded: true, exports: originalExports };
  delete require.cache[require.resolve('../../src/services/inventoryDraft.service.ts')];
});

// Browser re-run 2026-12-15: a label draft has no name or category. The item was named after its model number and the one-per-major-appliance rule never
// saw it, so a second dishwasher label added a second dishwasher. The type now comes from the label's own text.
test('a label draft is named for the appliance its label shows, and a second confirmed appliance remains a separate non-canonical record', async () => {
  prismaMock.inventoryOcrSession = { findUnique: async () => ({ rawText: 'BOSCH\nDISHWASHER\nMODEL SHP78CM5N\nSERIAL FD9901' }) };
  try {
    draftForFind = draft({ manufacturer: 'Bosch', modelNumber: 'SHP78CM5N', serialNumber: 'FD9901' });
    itemCreateCalls.length = 0;
    await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
    assert.equal(itemCreateCalls[0].name, 'Dishwasher');
    assert.equal(itemCreateCalls[0].category, 'APPLIANCE');
    assert.equal(itemCreateCalls[0].sourceHash, 'property_appliance::DISHWASHER');

    const findUnique = txMock.inventoryItem.findUnique;
    txMock.inventoryItem.findUnique = async () => ({ id: 'existing-dishwasher' });
    itemCreateCalls.length = 0;
    await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
    assert.equal(itemCreateCalls.length, 1);
    assert.equal(itemCreateCalls[0].sourceHash, null);
    assert.ok(itemCreateCalls[0].tags.includes('APPLIANCE_TYPE:DISHWASHER'));
    txMock.inventoryItem.findUnique = findUnique;

    // The same serial already on another item is the same physical item scanned twice.
    prismaMock.inventoryOcrSession = { findUnique: async () => ({ rawText: 'ACME\nMODEL X1' }) };
    const findMany = txMock.inventoryItem.findMany;
    txMock.inventoryItem.findMany = async () => [{ id: 'item-x', name: 'Basement freezer', serialNumber: 'fd-9901', serialNo: null }];
    await assert.rejects(service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1'), (err) => err.code === 'INVENTORY_ITEM_DUPLICATE_SERIAL');
    txMock.inventoryItem.findMany = findMany;
  } finally {
    delete prismaMock.inventoryOcrSession;
  }
});

test('a water-heater label is named and filed as one, and an existing water heater that may be the same unit stops the add (prod re-run 2026-12-15)', async () => {
  const { inferLabelSystemKind } = require('../../src/services/inventoryDraft.service.ts');
  assert.equal(inferLabelSystemKind('RATING PLATE - ELECTRIC WATER HEATER\nRHEEM'), 'WATER_HEATER');
  assert.equal(inferLabelSystemKind('Basement furnace'), 'FURNACE');
  assert.equal(inferLabelSystemKind('HVAC Furnace'), 'FURNACE');
  assert.equal(inferLabelSystemKind('Water Heater'), 'WATER_HEATER');
  assert.equal(inferLabelSystemKind('Refrigerator'), null);
  prismaMock.inventoryOcrSession = { findUnique: async () => ({ rawText: 'RATING PLATE - ELECTRIC WATER HEATER\nRHEEM\nMODEL XE50T10H45U0\nSERIAL RH202408194521' }) };
  const findMany = txMock.inventoryItem.findMany;
  try {
    draftForFind = draft({ manufacturer: 'RHEEM', modelNumber: 'XE50T10H45U0', serialNumber: 'RH202408194521' });
    // No water heater yet: added as "Water heater", Plumbing.
    itemCreateCalls.length = 0;
    await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
    assert.equal(itemCreateCalls[0].name, 'Water heater');
    assert.equal(itemCreateCalls[0].category, 'PLUMBING');
    assert.equal(itemCreateCalls[0].sourceHash, null, 'a system is not one-per-home');
    // The existing Water Heater has no serial: it may be this unit, so nothing is added.
    txMock.inventoryItem.findMany = async () => [{ id: 'wh-1', name: 'Water Heater', serialNumber: null, serialNo: null, modelNumber: null, model: null }];
    itemCreateCalls.length = 0;
    await assert.rejects(service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1'), (err) => err.code === 'INVENTORY_ITEM_LIKELY_DUPLICATE' && err.details.existingItemId === 'wh-1' && /“Water Heater” is already in your inventory/.test(err.message));
    assert.equal(itemCreateCalls.length, 0);
    // A second unit whose serial differs from the existing one (and a different model) is added.
    txMock.inventoryItem.findMany = async () => [{ id: 'wh-1', name: 'Water Heater', serialNumber: 'OTHER-555', serialNo: null, modelNumber: 'PROG50', model: null }];
    itemCreateCalls.length = 0;
    await service.confirmDraftToInventoryItem('property-1', 'user-1', 'draft-1');
    assert.equal(itemCreateCalls.length, 1);
  } finally {
    txMock.inventoryItem.findMany = findMany;
    delete prismaMock.inventoryOcrSession;
  }
});
