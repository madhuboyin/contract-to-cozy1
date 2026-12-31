// Rooms and inventory review 2026-12-31: a room can be added with the item, an installation date can be given, and no room is out of reach.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const handler = require('../../src/services/ask/handlers/inventory.handler.ts');
require('../../src/services/ask/handlers/recordConfirm.handler.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const coverage = require('../../src/services/coverageAnalysis.service.ts');
const risk = require('../../src/services/riskPremiumOptimizer.service.ts');
const doNothing = require('../../src/services/doNothingSimulator.service.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
const { InventoryService } = require('../../src/services/inventory.service.ts');
const { InventoryCreateInputSchema } = require('../../src/services/ask/support/commandInputs.ts');
const { AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { loadEventAddOptions } = require('../../src/services/ask/support/homeEventAddEditor.ts');

const saved = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, create: handler.inventoryService.createItem, cov: coverage.markCoverageAnalysisStale, risk: risk.markRiskPremiumOptimizerStale, dn: doNothing.markDoNothingRunsStale, rec: executeOperation.reconcileAskExecutionSideEffects };
let rooms; let items; let created; let property;
// Honours `take`, so a list that is cut short is caught.
const cut = (rows, args) => (args?.take ? rows.slice(0, args.take) : rows);
test.beforeEach(() => {
  rooms = []; items = []; created = []; property = { basementConfiguration: null, foundationType: null };
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER' });
  prismaModule.prisma = {
    inventoryRoom: { findMany: async (args) => cut(rooms, args) },
    inventoryItem: { findMany: async (args) => cut(items, args), findFirst: async () => null },
    property: { findUnique: async () => property },
  };
  handler.inventoryService.createItem = async (_propertyId, data) => { created.push(data); return { id: 'i-new' }; };
  coverage.markCoverageAnalysisStale = async () => undefined; risk.markRiskPremiumOptimizerStale = async () => undefined; doNothing.markDoNothingRunsStale = async () => undefined;
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; propertyAccess.resolvePropertyAccess = saved.access; handler.inventoryService.createItem = saved.create;
  coverage.markCoverageAnalysisStale = saved.cov; risk.markRiskPremiumOptimizerStale = saved.risk; doNothing.markDoNothingRunsStale = saved.dn; executeOperation.reconcileAskExecutionSideEffects = saved.rec;
});
const review = (answer) => handler.inventoryItemCreateResult('u1', 'p1', InventoryCreateInputSchema.parse(answer), null);
const confirm = (parameters) => confirmCapabilityInvoke('INVENTORY_ITEM_CREATE', { userId: 'u1', execution: { id: 'e1', propertyId: 'p1', userId: 'u1', operationId: 'INVENTORY_ITEM_CREATE', createdAt: new Date() }, parameters: JSON.parse(JSON.stringify(parameters)), access: { role: 'OWNER' }, command: getAskDomainCommandByOperation('INVENTORY_ITEM_CREATE') });
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Room ${String(i).padStart(3, '0')}` }));
const fridge = { name: 'Fridge', category: 'APPLIANCE' };

test('a home with no rooms can add the room and the appliance together, and one confirm writes both', async () => {
  const form = await handler.inventoryItemCreateResult('u1', 'p1', undefined, null);
  const request = AskCaptureRequestSchema.parse(form.captureRequests[0]);
  const field = (key) => request.inputSchema.fields.find((candidate) => candidate.key === key);
  assert.deepEqual(field('roomId').inputSchema.options.map((option) => option.value), ['NEW_ROOM', 'NONE']);
  assert.deepEqual([field('newRoomType').when, field('newRoomType').required, field('newRoomName').required], [{ fieldKey: 'roomId', operator: 'EQUALS', value: 'NEW_ROOM' }, true, false]);

  const card = await review({ ...fridge, roomId: 'NEW_ROOM', newRoomType: 'KITCHEN' });
  assert.equal(card.status, 'NEEDS_CONFIRMATION');
  assert.equal(card.confirmation.fields.find((entry) => entry.label === 'Room').value, 'Kitchen (new room)');
  assert.equal(card.confirmation.confirmLabel, 'Add room and item');
  assert.equal(created.length, 0, 'nothing is written at review');
  const { result } = await confirm(card.parameters);
  assert.deepEqual([created[0].newRoom, created[0].roomId], [{ type: 'KITCHEN', name: 'Kitchen' }, null]);
  assert.equal(result.blocks[0].title, 'Room and item added');
  assert.equal(result.blocks[0].details.find((entry) => entry.label === 'Room').value, 'Kitchen');
});

test('a new room needs a type and a name the home does not use yet; one left for a recorded room is dropped', async () => {
  rooms = [{ id: 'r1', name: 'Kitchen' }];
  assert.equal(InventoryCreateInputSchema.safeParse({ ...fridge, roomId: 'NEW_ROOM' }).success, false);
  const clash = await review({ ...fridge, roomId: 'NEW_ROOM', newRoomType: 'OTHER', newRoomName: ' kitchen ' });
  assert.equal(clash.reasonCode, 'ROOM_NAME_ALREADY_USED');
  assert.equal(clash.captureRequests[0].currentAnswer.name, 'Fridge', 'what was typed is kept');
  const recorded = InventoryCreateInputSchema.parse({ ...fridge, roomId: 'r1', newRoomType: 'OFFICE', newRoomName: 'Den' });
  assert.deepEqual([recorded.newRoomType, recorded.newRoomName], [null, null]);
});

test('a named room that is not recorded is ready to be added, and a basement the profile rules out is pointed out', async () => {
  const seeded = await handler.inventoryItemCreateResult('u1', 'p1', undefined, null, null, { entered: { name: 'Microwave', category: 'APPLIANCE' }, unresolvedRoomName: 'pantry' });
  assert.deepEqual([seeded.captureRequests[0].currentAnswer.roomId, seeded.captureRequests[0].currentAnswer.newRoomName], [null, 'Pantry']);
  property = { basementConfiguration: 'NONE', foundationType: null };
  const card = await review({ ...fridge, roomId: 'NEW_ROOM', newRoomType: 'BASEMENT' });
  assert.match(card.confirmation.description, /no basement/);
});

test('an installation date is reviewed and saved as exactly as it is known', async () => {
  for (const [answer, words, precision, day] of [[{ precision: 'YEAR', value: '2019' }, '2019', 'YEAR', '2019-01-01'], [{ precision: 'MONTH', value: '2019-06' }, 'Jun 2019', 'MONTH', '2019-06-01'], [{ precision: 'EXACT_DATE', value: '2019-06-04' }, 'Jun 4, 2019', 'EXACT_DATE', '2019-06-04']]) {
    created = [];
    const card = await review({ name: 'Furnace', category: 'HVAC', roomId: 'NONE', installedOn: answer });
    assert.equal(card.confirmation.fields.find((entry) => entry.label === 'Installation date').value, words);
    const { result } = await confirm(card.parameters);
    assert.deepEqual([created[0].installedOn, created[0].installedOnPrecision, created[0].purchasedOn], [day, precision, null]);
    assert.equal(result.blocks[0].details.find((entry) => entry.label === 'Installation date').value, words);
  }
  assert.equal(InventoryCreateInputSchema.safeParse({ name: 'Furnace', category: 'HVAC', roomId: 'NONE', installedOn: { precision: 'YEAR', value: '2999' } }).success, false);
});

test('a room past the fiftieth is offered, preselected, accepted and saved, here and on an event', async () => {
  rooms = many(75);
  const form = await handler.inventoryItemCreateResult('u1', 'p1', undefined, null, 'r74');
  const options = form.captureRequests[0].inputSchema.fields.find((field) => field.key === 'roomId').inputSchema.options;
  assert.equal(form.captureRequests[0].currentAnswer.roomId, 'r74');
  assert.equal(options.length, 77);
  assert.equal(options[0].value, 'NEW_ROOM', 'above a long list, not below it');
  const card = await review({ ...fridge, roomId: 'r74' });
  assert.equal(card.status, 'NEEDS_CONFIRMATION');
  await confirm(card.parameters);
  assert.equal(created[0].roomId, 'r74');
  assert.equal((await handler.inventoryRoomLinkOptions('p1')).length, 76);
  assert.equal((await loadEventAddOptions('p1')).rooms.length, 75);
});

test('the writer makes the room and the item in one transaction, and a failed item leaves no room behind', async () => {
  const log = [];
  const tx = { inventoryRoom: { create: async ({ data }) => { log.push(['room', data]); return { id: 'r-new' }; } }, inventoryItem: { create: async ({ data }) => { log.push(['item', data.roomId, data.installedOnPrecision]); throw new Error('stop'); } } };
  prismaModule.prisma.$transaction = async (run) => { log.push(['begin']); return run(tx); };
  await assert.rejects(new InventoryService().createItem('p1', { ...fridge, newRoom: { type: 'KITCHEN', name: ' My  Kitchen ' }, installedOn: '2019-01-01', installedOnPrecision: 'YEAR' }, 'u1'), /stop/);
  assert.deepEqual(log, [['begin'], ['room', { propertyId: 'p1', type: 'KITCHEN', name: 'My Kitchen' }], ['item', 'r-new', 'YEAR']]);
  rooms = [{ id: 'r1', name: 'my kitchen' }];
  await assert.rejects(new InventoryService().createItem('p1', { ...fridge, newRoom: { type: 'KITCHEN', name: 'My Kitchen' } }, 'u1'), (error) => error.code === 'ROOM_ALREADY_EXISTS');
});
