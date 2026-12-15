const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// SU-55 (browser re-run 2026-12-15): "Attach the furnace manual to my furnace." With two furnace-like items, Ask offers a picker of this home's items and records,
// links nothing until one item and one record are chosen and confirmed, and never chooses by list order. No database, browser or native module.

const sharpPath = require.resolve('sharp');
require.cache[sharpPath] = { id: sharpPath, filename: sharpPath, loaded: true, exports: () => { throw new Error('sharp is stubbed in tests'); }, children: [], paths: [] };

const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { homeRecordsService } = require('../../src/services/homeRecords.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskOperation, ASK_INTERNAL_OPERATION_IDS } = require('../../src/services/ask/askOperationRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { parseRecordLinkMessage, narrowByWords } = require('../../src/services/ask/support/inventoryRecordLink.ts');
const { inventoryRecordLinkResult, recordLinkFormVersion, recordLinkConfirmVersion } = require('../../src/services/ask/handlers/inventoryRecordLink.handler.ts');

const OP = 'INVENTORY_ITEM_RECORD_LINK';
const T = new Date('2026-12-15T10:00:00Z');
const ITEMS = [
  { id: 'i-fridge', name: 'Refrigerator', category: 'APPLIANCE', updatedAt: T, room: { name: 'Kitchen' } },
  { id: 'i-furnace-b', name: 'Basement furnace', category: 'HVAC', updatedAt: T, room: { name: 'Basement' } },
  { id: 'i-furnace-a', name: 'Attic furnace', category: 'HVAC', updatedAt: T, room: null },
];
const RECORDS = [
  { id: 'r-manual', title: 'manual_furnace_carrier_59mn7', description: null, recordType: 'OTHER', updatedAt: T, currentVersionId: 'v1' },
  { id: 'r-fridge-manual', title: 'manual_refrigerator_lg_lrmvs3006s', description: null, recordType: 'OTHER', updatedAt: T, currentVersionId: 'v2' },
  { id: 'r-receipt', title: 'receipt_dishwasher', description: null, recordType: 'RECEIPT', updatedAt: T, currentVersionId: 'v3' },
];

function withHome({ role = 'OWNER', items = ITEMS, records = RECORDS, existingLink = null } = {}) {
  const saved = { a: propertyAccess.resolvePropertyAccess, i: prisma.inventoryItem, r: prisma.propertyRecord, l: prisma.propertyRecordLink, add: homeRecordsService.addLink };
  const links = [];
  const recordWheres = [];
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'user-1', propertyId: 'prop-1' });
  prisma.inventoryItem = { findMany: async (args) => { assert.equal(args.where.propertyId, 'prop-1'); return items; } };
  prisma.propertyRecord = { findMany: async (args) => { recordWheres.push(args.where); return records; } };
  prisma.propertyRecordLink = { findFirst: async () => existingLink };
  homeRecordsService.addLink = async (input) => { links.push(input); return { id: 'link-1' }; };
  return { links, recordWheres, restore() { propertyAccess.resolvePropertyAccess = saved.a; prisma.inventoryItem = saved.i; prisma.propertyRecord = saved.r; prisma.propertyRecordLink = saved.l; homeRecordsService.addLink = saved.add; } };
}
const invoke = (message, launchContext = { surface: 'ASK_PAGE' }) => capabilityInvoke(OP, { userId: 'user-1', propertyId: 'prop-1', message, launchContext }, { propertyAccess: { role: 'OWNER' } });
const ctx = (parameters, role = 'OWNER') => ({ userId: 'user-1', execution: { id: 'exec-1', propertyId: 'prop-1', createdAt: T }, access: { role }, parameters, command: getAskDomainCommandByOperation(OP) });

test('the typed request routes to the link command; questions, uploads and item adds do not', () => {
  for (const message of ['Attach the furnace manual to my furnace.', 'Link the dishwasher receipt to my dishwasher.', 'Attach the Carrier warranty to my furnace', 'Connect this manual with the water heater']) {
    assert.equal(resolveAskOperation(message).operationId, OP, message);
  }
  for (const message of ['How do I attach a manual to my furnace?', 'Attach a receipt to my home records.', 'Attach a photo to this conversation', 'Add a dishwasher to the kitchen.', 'Which manuals are on file?', 'Move my refrigerator to the basement.']) {
    assert.notEqual(resolveAskOperation(message).operationId, OP, message);
  }
  assert.ok(ASK_INTERNAL_OPERATION_IDS.has(OP), 'a write command is never reached by fuzzy retrieval');
  assert.deepEqual(parseRecordLinkMessage('Attach the furnace manual to my furnace.'), { recordWord: 'manual', recordQualifiers: ['furnace'], itemWords: ['furnace'], purpose: 'MANUAL' });
  assert.equal(parseRecordLinkMessage('Add the receipt to my refrigerator.').purpose, 'RECEIPT');
  assert.equal(narrowByWords(['a', 'b'], (x) => x, ['zzz']).narrowed, false, 'no match lists every row');
});

test('two furnaces: a picker of this home\'s furnaces and its furnace manual, and nothing linked', async () => {
  const home = withHome();
  try {
    const result = await invoke('Attach the furnace manual to my furnace.');
    assert.equal(result.status, 'NEEDS_CONTEXT');
    const [itemField, recordField] = result.captureRequests[0].inputSchema.fields;
    assert.deepEqual(itemField.inputSchema.options.map((o) => o.value), ['i-furnace-b', 'i-furnace-a']);
    assert.deepEqual(recordField.inputSchema.options.map((o) => o.value), ['r-manual']);
    assert.deepEqual(result.captureRequests[0].currentAnswer, {}, 'nothing is pre-chosen');
    assert.equal(result.captureRequests[0].expectedContextVersion, recordLinkFormVersion(['i-furnace-b', 'i-furnace-a'], ['r-manual']));
    assert.match(result.blocks[0].body, /2 items match “furnace”/);
    assert.equal(home.links.length, 0);
    assert.deepEqual(home.recordWheres[0], { propertyId: 'prop-1', lifecycleStatus: 'ACTIVE' }, 'an owner sees every active record');
  } finally { home.restore(); }
});

test('the chosen item and record make a confirmation; anything outside the offered options, or a changed list, makes none', async () => {
  const home = withHome();
  try {
    const request = parseRecordLinkMessage('Attach the furnace manual to my furnace.');
    const launch = { request, itemIds: ['i-furnace-b', 'i-furnace-a'], recordIds: ['r-manual'] };
    const review = await inventoryRecordLinkResult('user-1', 'prop-1', request, { answer: { itemId: 'i-furnace-a', recordId: 'r-manual' }, launch });
    assert.equal(review.status, 'NEEDS_CONFIRMATION');
    assert.equal(review.parameters.recordLinkItemId, 'i-furnace-a');
    assert.equal(review.parameters.recordLinkPurpose, 'MANUAL');
    assert.deepEqual(review.confirmation.fields.map((f) => f.value), ['Attic furnace (Whole home or no room)', 'manual furnace carrier 59mn7', 'manual']);
    const outside = await inventoryRecordLinkResult('user-1', 'prop-1', request, { answer: { itemId: 'i-fridge', recordId: 'r-manual' }, launch });
    assert.equal(outside.reasonCode, 'INVENTORY_RECORD_LINK_OPTION_UNAVAILABLE');
    await assert.rejects(inventoryRecordLinkResult('user-1', 'prop-1', request, { answer: { itemId: 'i-furnace-a', recordId: 'r-manual' }, launch: { ...launch, itemIds: ['i-furnace-b'] } }), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
    assert.equal(home.links.length, 0);
  } finally { home.restore(); }
});

test('confirming links the record to the item as its manual; a stale confirmation or a viewer links nothing', async () => {
  const home = withHome();
  try {
    const item = ITEMS[2]; const record = RECORDS[0];
    const parameters = { recordLinkItemId: item.id, recordLinkRecordId: record.id, recordLinkPurpose: 'MANUAL', recordLinkVersion: recordLinkConfirmVersion(item, record) };
    const done = await confirmCapabilityInvoke(OP, ctx(parameters));
    assert.equal(done.result.reasonCode, 'INVENTORY_RECORD_LINKED');
    // Prod re-run 2026-12-15: a file-name title read as an internal code and the whole receipt was replaced with "details could not be shown".
    const { validateAskConfirmedCompletion } = require('../../src/services/ask/askAnswerTrustValidator.ts');
    const checked = validateAskConfirmedCompletion({ question: 'Attach the furnace manual to my furnace.', operationId: OP, propertyId: 'prop-1', householdRole: 'OWNER', result: done.result });
    assert.notEqual(checked.result.status, 'FAILED_RETRYABLE', JSON.stringify(checked.trust.reasonCodes));
    assert.match(done.result.blocks[0].description, /manual furnace carrier 59mn7/);
    assert.equal(done.artifactId, 'link-1');
    assert.deepEqual({ ...home.links[0], label: undefined }, { propertyId: 'prop-1', recordId: 'r-manual', userId: 'user-1', role: 'OWNER', entityType: 'INVENTORY_ITEM', entityId: 'i-furnace-a', purpose: 'MANUAL', label: undefined });
    await assert.rejects(confirmCapabilityInvoke(OP, ctx({ ...parameters, recordLinkVersion: 'old' })), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
    await assert.rejects(confirmCapabilityInvoke(OP, ctx(parameters, 'VIEWER')), (e) => e.code === 'ASK_PERMISSION_REQUIRED');
    assert.equal(home.links.length, 1);
  } finally { home.restore(); }
});

test('an existing link is reported, not duplicated; a viewer and a home with no items are told so', async () => {
  let home = withHome({ existingLink: { id: 'link-0' } });
  try {
    const item = ITEMS[1]; const record = RECORDS[0];
    const done = await confirmCapabilityInvoke(OP, ctx({ recordLinkItemId: item.id, recordLinkRecordId: record.id, recordLinkPurpose: 'MANUAL', recordLinkVersion: recordLinkConfirmVersion(item, record) }));
    assert.equal(done.result.reasonCode, 'INVENTORY_RECORD_ALREADY_LINKED');
    assert.equal(home.links.length, 0);
  } finally { home.restore(); }
  home = withHome({ role: 'VIEWER' });
  try { assert.equal((await invoke('Attach the furnace manual to my furnace.')).reasonCode, 'INVENTORY_RECORD_LINK_PERMISSION_REQUIRED'); } finally { home.restore(); }
  home = withHome({ items: [] });
  try { assert.equal((await invoke('Attach the furnace manual to my furnace.')).reasonCode, 'INVENTORY_RECORD_LINK_NO_ITEMS'); } finally { home.restore(); }
  home = withHome();
  try {
    assert.equal((await invoke('Attach the furnace manual to my furnace.', { surface: 'ASK_REFRESH' })).reasonCode, 'INVENTORY_RECORD_LINK_NOT_UNDERSTOOD', 'a refresh never reopens the form');
  } finally { home.restore(); }
});

test('the full routing cascade starts the link command from a typed request (provisional proposal), not only resolveAskOperation', () => {
  const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
  for (const message of ['Attach the furnace manual to my furnace.', 'Link the dishwasher receipt to my dishwasher.']) {
    const decision = resolveAskRoutingCascade(message, { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'prop-1' });
    assert.equal(decision.operation.operationId, OP, message);
    assert.equal(decision.stage, 'PROVISIONAL', message);
  }
});

test('an item\'s document count includes the Home Records linked to it, so an attached manual is not "0 documents"', () => {
  const { inventoryMissingFacts, itemDocumentCount } = require('../../src/services/ask/handlers/inventory.handler.ts');
  const item = { brand: 'Carrier', manufacturer: null, model: 'X', modelNumber: null, serialNo: 'S', serialNumber: null, purchasedOn: new Date('2020-01-01'), documents: [], linkedWarranties: [], insurancePolicyId: 'p', coverageEvidenceStatus: 'KNOWN' };
  assert.equal(itemDocumentCount(item), 0);
  assert.ok(inventoryMissingFacts(item).includes('Documents'));
  const linked = { ...item, homeRecordLinks: [{ linkId: 'l1' }] };
  assert.equal(itemDocumentCount(linked), 1);
  assert.ok(!inventoryMissingFacts(linked).includes('Documents'));
});
