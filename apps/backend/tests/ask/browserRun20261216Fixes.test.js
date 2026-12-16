// Fixes from the rooms, inventory, warranty and insurance browser run of 2026-12-16 (one Ask Cozy conversation, 46 prompts; FRD 1.608).
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const prismaModule = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { cancellationCopy } = require('../../src/services/ask/execution/askConfirm.ts');
const { itemLeadFact } = require('../../src/services/ask/handlers/inventory.handler.ts');
const { INVENTORY_VALUE_QUESTION, matchesInventoryAnswerContract } = require('../../src/services/ask/askInventoryIntent.ts');
const { warrantiesFromRecords, warrantyProviderFocus, warrantyCoverageLead } = require('../../src/services/ask/handlers/warranties.handler.ts');
const { WARRANTY_CLAIM_QUESTION } = require('../../src/services/ask/support/warrantyClaimQuestion.ts');
const { warrantyCategoryForInventoryCategory } = require('../../src/services/ask/conversationalUnderstanding/conversationalCapture.ts');
const { roomDeleteResult } = require('../../src/services/ask/handlers/inventoryDeleteCommands.handler.ts');
const { insurancePerilOf, nonHomePolicyKind } = require('../../src/services/ask/support/insurancePolicyCommand.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');

const eligible = Object.values(ASK_OPERATION_DEFINITIONS).map((d) => d.operationId).filter((id) => !id.startsWith('BUYER_'));
const route = async (message) => (await resolveAskRoutingCascade(message, { propertyId: 'p1', eligibleOperationIds: eligible })).operation?.operationId;

test('the prompts that missed their answer now reach it', async () => {
  const expected = {
    'Which rooms have no items?': 'INVENTORY_LOOKUP',
    'Show items near end of life': 'INVENTORY_LOOKUP',
    'Which systems are nearing end of life?': 'INVENTORY_LOOKUP',
    'Which appliances will need replacing soon?': 'APPLIANCE_FAILURE_RISK',
    'Where is my water heater?': 'INVENTORY_LOOKUP',
    'Show my HVAC equipment': 'INVENTORY_LOOKUP',
    "What's in the Home Office?": 'INVENTORY_LOOKUP',
    'What is the total value of my inventory?': 'INVENTORY_LOOKUP',
    'Which items are missing serial numbers?': 'INVENTORY_LOOKUP',
    'Do I have a manual for my furnace?': 'DOCUMENT_LOOKUP',
    'Which policies expire soon?': 'COVERAGE_GAPS',
    'Does my policy cover flood?': 'COVERAGE_GAPS',
    'Is my home underinsured?': 'COVERAGE_GAPS',
    'Update my State Farm premium to $2,100': 'COVERAGE_COMMAND',
    'My dishwasher broke, is it covered?': 'WARRANTY_LOOKUP',
    'How do I file a claim on my home warranty?': 'WARRANTY_LOOKUP',
    'Scan an appliance label': 'CAPABILITY_DISCOVERY',
  };
  for (const [message, operationId] of Object.entries(expected)) assert.equal(await route(message), operationId, message);
  // Drafting a warranty claim is still the claim command; only asking how it works gets the steps.
  assert.equal(await route('file a warranty claim for my dishwasher'), 'CLAIM_FILE');
  // Pre-existing sweep regressions fixed on the way: a refinance delete is never an inventory delete.
  assert.notEqual(await route('delete my refinance scenario'), 'INVENTORY_ITEM_CORRECT');
  assert.equal(await route('are any of my appliances recalled'), 'RECALL_REVIEW');
  assert.equal(await route('Delete the wine cooler'), 'INVENTORY_ITEM_CORRECT');
});

test('D3: cancelling a room delete says the room was not deleted, not "not renamed"', () => {
  const base = { title: 'Room not renamed', body: 'The room was not renamed.' };
  assert.deepEqual(cancellationCopy(base, { inventoryDelete: { kind: 'ROOM' } }), { title: 'Room not deleted', body: 'The room was not deleted. Nothing changed.' });
  assert.equal(cancellationCopy(base, { inventoryDelete: { kind: 'ITEM' } }).title, 'Item not deleted');
  assert.deepEqual(cancellationCopy(base, {}), base);
});

test('a "where is" or "when did I buy" question is answered first', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  assert.equal(itemLeadFact({ name: 'Water Heater', room: null, purchasedOn: null }, 'Where is my water heater?', now).title, 'Water Heater has no room recorded');
  assert.equal(itemLeadFact({ name: 'Washer', room: { name: 'Laundry' }, purchasedOn: null }, 'Where is my washer?', now).title, 'Washer is in the Laundry');
  const bought = itemLeadFact({ name: 'Dishwasher', room: null, purchasedOn: new Date('2018-01-01T12:00:00Z') }, 'When did I buy my dishwasher?', now);
  assert.match(bought.title, /^You bought Dishwasher on .*2018/);
  assert.match(bought.sentence, /about 8 years ago/);
  assert.equal(itemLeadFact({ name: 'Dishwasher', room: null, purchasedOn: null }, 'Show my dishwasher', now), null);
});

test('inventory value: the question is recognised and its summary is the normal answer', () => {
  for (const m of ['What is the total value of my inventory?', 'How much is my stuff worth?', 'total value of my appliances']) assert.ok(INVENTORY_VALUE_QUESTION.test(m), m);
  assert.ok(!INVENTORY_VALUE_QUESTION.test('What is the value of my home?'));
  const result = { status: 'ANSWERED', blocks: [{ type: 'SUMMARY', id: 'inventory-value', title: 'Recorded replacement value: $4,200', body: '', tone: 'DEFAULT', actions: [] }] };
  assert.equal(matchesInventoryAnswerContract('What is the total value of my inventory?', result), true);
});

test('warranties: provider after "from", the home plan for an unlinked item, coverage, next expiry, claim steps', () => {
  const NOW = new Date('2026-12-16T12:00:00Z');
  const day = (n) => new Date(NOW.getTime() + n * 86_400_000);
  const rec = (id, o = {}) => ({ id, propertyId: 'p1', providerName: `Provider ${id}`, category: 'APPLIANCE', coverageDetails: null, startDate: day(-300), expiryDate: day(300), updatedAt: day(-5), inventoryItem: null, documents: [], ...o });
  const records = [rec('plan', { providerName: 'Acme Home Warranty', category: 'HOME_WARRANTY_PLAN', expiryDate: new Date('2027-12-31T12:00:00Z') }), rec('tv', { providerName: 'BestCare', inventoryItem: { name: 'TV' } })];
  const build = (message) => warrantiesFromRecords({ message, propertyId: 'p1', records, canWrite: true, ownedIds: new Set(), now: NOW });

  assert.deepEqual(warrantyProviderFocus('Show my warranties from Acme', ['Acme Home Warranty', 'BestCare']), { named: ['Acme Home Warranty'], unmatched: null });
  assert.equal(warrantyProviderFocus('Show my warranties from Choice', ['Acme Home Warranty']).unmatched, 'Choice');

  const furnace = build('Is my furnace under warranty?');
  const summary = furnace.blocks[0];
  assert.equal(summary.title, 'No warranty is linked to your furnace');
  assert.match(summary.body, /Your Acme Home Warranty plan is active until Dec 31, 2027/);
  assert.match(summary.body, /coverage details aren’t recorded/);

  const cover = build('What does my home warranty cover?');
  assert.equal(cover.blocks[0].title, 'The Acme Home Warranty coverage isn’t recorded');
  assert.deepEqual(warrantyCoverageLead([{ providerName: 'Acme', coverageDetails: 'HVAC, plumbing' }]).title, 'What the Acme warranty covers');

  const thisYear = build('Which warranties expire this year?');
  assert.match(thisYear.blocks[0].body, /The next to expire is BestCare/);

  assert.ok(WARRANTY_CLAIM_QUESTION.test('How do I file a claim on my home warranty?'));
  assert.ok(!WARRANTY_CLAIM_QUESTION.test('File a warranty claim for my dishwasher'));
  assert.ok(!WARRANTY_CLAIM_QUESTION.test('Show my warranties'));
});

test('a warranty recorded for an item starts with the coverage type its category implies', () => {
  assert.equal(warrantyCategoryForInventoryCategory('APPLIANCE'), 'APPLIANCE');
  assert.equal(warrantyCategoryForInventoryCategory('ROOF_EXTERIOR'), 'ROOFING');
  assert.equal(warrantyCategoryForInventoryCategory('SAFETY'), null);
});

test('room delete refusal lists each item with Move and Delete', async () => {
  const savedResolve = propertyAccess.resolvePropertyAccess;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  const saved = prismaModule.prisma;
  try {
    prismaModule.prisma = {
      inventoryRoom: { findFirst: async () => ({ id: 'room-1', name: 'Basement', type: 'BASEMENT', floorLevel: -1, updatedAt: new Date('2026-09-01'), _count: { items: 1 } }) },
      inventoryItem: { findMany: async () => [{ id: 'item-1', name: 'Furnace', category: 'HVAC' }] },
    };
    const refused = await roomDeleteResult('u1', 'p1', { entityId: 'room-1' });
    assert.equal(refused.reasonCode, 'ROOM_DELETE_HAS_ITEMS');
    const list = refused.blocks.find((block) => block.id === 'room-delete-items');
    const row = list.sections[0].items[0];
    assert.equal(row.title, 'Furnace');
    assert.deepEqual(row.actions.map((action) => [action.id, action.entityId]), [['correct-inventory-room', 'item-1'], ['delete-inventory-item', 'item-1']]);
    // Prod showed "This saved response can't be displayed": list-row actions reject START_WORKFLOW.
    for (const block of refused.blocks) assert.ok(AskPresentationBlockSchema.safeParse(block).success, block.id);
  } finally { prismaModule.prisma = saved; propertyAccess.resolvePropertyAccess = savedResolve; }
});

test('insurance: a car policy is not a home policy, and a peril question names its peril', () => {
  assert.ok(nonHomePolicyKind('Add my auto insurance policy'));
  assert.equal(nonHomePolicyKind('Add my homeowners insurance policy'), null);
  assert.equal(insurancePerilOf('Does my policy cover flood?'), 'FLOOD');
  assert.equal(insurancePerilOf('Is my home underinsured?'), 'ADEQUACY');
});

// Browser re-run of 2026-12-16 after deploy: what the second pass found.
test('re-run: "do not have warranties" lists the items without one', () => {
  const { inventoryWarrantyFilter } = require('../../src/services/ask/handlers/inventory.handler.ts');
  assert.equal(inventoryWarrantyFilter('Which appliances do not have warranties?'), 'WITHOUT_WARRANTY');
  assert.equal(inventoryWarrantyFilter("Which items don't have a warranty?"), 'WITHOUT_WARRANTY');
  assert.equal(inventoryWarrantyFilter('Which items have a warranty?'), 'WITH_WARRANTY');
});

test('re-run: a question about rooms is not planned as a query over items', () => {
  const { parseDeterministicSemanticRequest } = require('../../src/services/ask/semantic/deterministicSemanticParser.ts');
  const job = (m) => parseDeterministicSemanticRequest(m).facets?.[0]?.evidence?.jobMatch ?? null;
  assert.notEqual(job('Which rooms have no items?'), 'query.inventory_item.relation_boolean');
  assert.equal(job('Which items have no room?'), 'query.inventory_item.relation_boolean');
});

test('re-run: "Delete Basement" is the room delete, refused while it has items', async () => {
  const { inventoryDeleteResult } = require('../../src/services/ask/handlers/inventoryDeleteCommands.handler.ts');
  const savedResolve = propertyAccess.resolvePropertyAccess;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  const saved = prismaModule.prisma;
  try {
    prismaModule.prisma = {
      inventoryRoom: { findFirst: async ({ where }) => (where.id === 'room-1' || where.name ? { id: 'room-1', name: 'Basement', type: 'BASEMENT', floorLevel: -1, updatedAt: new Date('2026-09-01'), _count: { items: 1 } } : null) },
      inventoryItem: { findMany: async () => [{ id: 'item-1', name: 'Furnace', category: 'HVAC', room: { name: 'Basement' }, _count: {} }] },
    };
    const result = await inventoryDeleteResult('u1', 'p1', undefined, 'Delete Basement');
    assert.equal(result.reasonCode, 'ROOM_DELETE_HAS_ITEMS');
  } finally { prismaModule.prisma = saved; propertyAccess.resolvePropertyAccess = savedResolve; }
});

test('re-run: cancelling a warranty or policy delete says it was not deleted', () => {
  const base = { title: 'x', body: 'y' };
  assert.equal(cancellationCopy(base, { warrantyRemoval: { kind: 'DELETE', warrantyId: 'w' } }).title, 'Warranty not deleted');
  assert.equal(cancellationCopy(base, { insurancePolicy: { kind: 'DELETE', policyId: 'p' } }).title, 'Policy not deleted');
  assert.equal(cancellationCopy(base, { insurancePolicy: { kind: 'EDIT', policyId: 'p' } }).title, 'x');
});

test('re-run: the "Add the deductible" answer action is a workflow action the schema accepts', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../../src/services/ask/semantic/crossDomain/crossDomainExecutor.ts'), 'utf8');
  const literal = src.match(/\{ id: 'insurance-policy-edit', label: 'Add the deductible'[^}]*\}/)[0];
  assert.match(literal, /interactionType: 'START_WORKFLOW'/);
  const action = { id: 'insurance-policy-edit', label: 'Add the deductible', message: 'Edit this insurance policy.', operationId: 'COVERAGE_COMMAND', interactionType: 'START_WORKFLOW', style: 'SECONDARY', entityType: 'INSURANCE_POLICY', entityId: 'p1' };
  assert.ok(AskPresentationBlockSchema.safeParse({ type: 'SUMMARY', id: 's', title: 't', body: 'b', tone: 'DEFAULT', actions: [action] }).success);
});
