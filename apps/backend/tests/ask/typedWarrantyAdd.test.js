// Typed warranty add (FRD 1.605): a typed "record a warranty" opens the same add form as the list's and the item's add actions.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
require('../../src/services/ask/askOrchestrator.service.ts');
const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccessService = require('../../src/services/propertyAccess.service.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator');
const { applyAskAudiencePresentation } = require('../../src/services/ask/askAudiencePresentation.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { isProvisionalProposalOperation } = require('../../src/services/ask/fastPath/fastPathCertificates.ts');
const { isWarrantyAddRequest, warrantyAddSeedFromMessage, warrantyAddItemPhrase, matchItemsForWarranty } = require('../../src/services/ask/support/warrantyAdd.ts');

const eligible = Object.values(ASK_OPERATION_DEFINITIONS).map((d) => d.operationId).filter((id) => !id.startsWith('BUYER_'));
const route = async (message) => (await resolveAskRoutingCascade(message, { propertyId: 'p1', eligibleOperationIds: eligible })).operation?.operationId;

test('typed adds route to the warranty add form; claims, reminders, edits, deletes and warranty documents keep their own commands', async () => {
  assert.equal(isProvisionalProposalOperation('CAPTURE_WARRANTY_CONFIRM'), true);
  for (const m of ['Record a warranty in my home record.', 'Add a warranty', 'Add a warranty to my home record', 'Add a warranty for my dishwasher',
    'Add my Acme home warranty plan expiring December 31, 2027', 'I want to add a new warranty on the basement furnace', 'Add an extended warranty for my refrigerator from Sears']) {
    assert.equal(await route(m), 'CAPTURE_WARRANTY_CONFIRM', m);
  }
  for (const m of ['Add a warranty claim', 'Record a warranty claim for my dishwasher', 'Remind me when my warranty expires', 'Show my warranties', 'Delete the Sears warranty',
    'Change the expiry date on my warranty', 'Attach the warranty PDF to my furnace', 'Add the warranty card to my dishwasher']) {
    assert.notEqual(await route(m), 'CAPTURE_WARRANTY_CONFIRM', m);
    assert.equal(isWarrantyAddRequest(m), false, m);
  }
});

test('only stated values are read: provider, start and expiry dates, and the item', () => {
  assert.deepEqual(warrantyAddSeedFromMessage('Add my Acme home warranty plan expiring December 31, 2027'), { providerName: 'Acme', expiryDate: '2027-12-31', homePlan: true });
  assert.deepEqual(warrantyAddSeedFromMessage('Record a home warranty plan from Choice Home Warranty starting January 1, 2026 and ending 2027-12-31'),
    { providerName: 'Choice Home Warranty', startDate: '2026-01-01', expiryDate: '2027-12-31', homePlan: true });
  assert.deepEqual(warrantyAddSeedFromMessage('Add a warranty'), {});
  assert.equal(warrantyAddItemPhrase('Add a warranty for my dishwasher'), 'dishwasher');
  assert.equal(warrantyAddItemPhrase('Add a warranty to my home record'), null);
  assert.equal(warrantyAddItemPhrase('Add a warranty for my furnace.\nClarification: the Basement furnace'), 'Basement furnace');
  const items = [{ id: 'f1', name: 'Basement furnace' }, { id: 'f2', name: 'Attic furnace' }, { id: 'd1', name: 'Dishwasher' }];
  assert.deepEqual(matchItemsForWarranty('furnace', items).map((i) => i.id), ['f1', 'f2']);
  assert.deepEqual(matchItemsForWarranty('dishwashers', items).map((i) => i.id), ['d1']);
  assert.deepEqual(matchItemsForWarranty('Basement furnace', items).map((i) => i.id), ['f1']);
});

const withHome = async (items, role, fn) => {
  const savedItems = prisma.inventoryItem; const savedAccess = propertyAccessService.resolvePropertyAccess;
  prisma.inventoryItem = { findMany: async () => items, findFirst: async ({ where }) => items.find((i) => i.id === where.id) ?? null };
  propertyAccessService.resolvePropertyAccess = async () => ({ propertyId: 'p1', userId: 'u1', role, isOwner: role === 'OWNER' });
  try { return await fn(); } finally { prisma.inventoryItem = savedItems; propertyAccessService.resolvePropertyAccess = savedAccess; }
};
const invoke = (message) => capabilityInvoke('CAPTURE_WARRANTY_CONFIRM', { userId: 'u1', propertyId: 'p1', message });
// As executeOperation does: the adapter's source evidence and the household role are attached before the answer check, which drops a mutation action
// when either is missing.
const trusted = (message, result) => validateAskAnswerTrust({ question: message, operationId: 'CAPTURE_WARRANTY_CONFIRM', propertyId: 'p1',
  result: applyAskAudiencePresentation({ result: attachAskAuthoritativeSourceEvidence(result, [completedAskAuthoritativeSourceEvidence('CAPTURE_WARRANTY_CONFIRM')]), operationId: 'CAPTURE_WARRANTY_CONFIRM', householdRole: 'OWNER', journeyContext: null, propertyId: 'p1', lifecycleFramingEnabled: false }) }).result;
const items = [{ id: 'f1', name: 'Basement furnace' }, { id: 'f2', name: 'Attic furnace' }, { id: 'd1', name: 'Dishwasher', brand: 'BOSCH', room: { name: 'Kitchen' } }];

test('no item named: the whole-home plan form, pre-filled with what was stated', () => withHome(items, 'OWNER', async () => {
  const message = 'Add my Acme home warranty plan expiring December 31, 2027';
  const result = await invoke(message);
  assert.equal(result.status, 'NEEDS_CONTEXT');
  const [capture] = result.captureRequests;
  assert.equal(capture.title, 'Add your home warranty plan');
  assert.equal(capture.currentAnswer.providerName, 'Acme');
  assert.ok(!capture.inputSchema.fields.some((f) => f.key === 'category'), 'a plan has one type, so it is not asked');
  assert.deepEqual(capture.currentAnswer.expiryDate, { precision: 'EXACT_DATE', value: '2027-12-31' });
  assert.equal(capture.currentAnswer.startDate, null);
  assert.ok(trusted(message, result).blocks.length > 0);
}));

test('nothing named: asks what it covers, with the whole home first; with no items recorded the plan form opens', async () => {
  await withHome([...items, { id: 'd2', name: 'Dishwasher', room: { name: 'Bar' } }], 'OWNER', async () => {
    const result = trusted('Add a warranty from Sears', await invoke('Add a warranty from Sears'));
    assert.equal(result.reasonCode, 'WARRANTY_ADD_TARGET_REQUIRED');
    assert.equal(result.captureRequests[0].captureKey, 'CAPTURE_WARRANTY_TARGET');
    assert.deepEqual(result.captureRequests[0].inputSchema.fields[0].inputSchema.options.map((o) => o.label), ['My whole home (a home warranty plan)', 'Basement furnace', 'Attic furnace', 'Dishwasher (Kitchen)', 'Dishwasher (Bar)']);
    assert.deepEqual(result.parameters.warrantySeed, { providerName: 'Sears' });
    const plan = await invoke('Record a home warranty plan.');
    assert.equal(plan.reasonCode, 'WARRANTY_ADD_INPUT_REQUIRED');
  });
  await withHome([], 'OWNER', async () => assert.equal((await invoke('Add a warranty')).captureRequests[0].title, 'Add your home warranty plan'));
});

test('one matching item: that item\'s form; several: asks which; none: says so and offers the home plan', () => withHome(items, 'OWNER', async () => {
  const one = await invoke('Add a warranty for my dishwasher');
  assert.equal(one.status, 'NEEDS_CONTEXT');
  assert.deepEqual(one.captureRequests[0].about, { name: 'Dishwasher', detail: 'BOSCH · Kitchen' });
  assert.equal(one.parameters.inventoryItemId, 'd1');
  assert.equal(one.captureRequests[0].title, 'Record warranty for Dishwasher');

  const several = await invoke('Add a warranty for my furnace');
  assert.equal(several.reasonCode, 'WARRANTY_ADD_ITEM_AMBIGUOUS');
  assert.ok(several.clarification?.allowFreeText);
  assert.match(several.blocks[0].body, /Basement furnace, Attic furnace|Attic furnace, Basement furnace/);
  const resumed = await invoke('Add a warranty for my furnace\nClarification: Basement furnace');
  assert.equal(resumed.parameters.inventoryItemId, 'f1');

  const message = 'Add a warranty for my hot tub';
  const none = trusted(message, await invoke(message));
  assert.equal(none.reasonCode, 'WARRANTY_ADD_ITEM_NOT_FOUND');
  assert.match(none.blocks[0].title, /No item called “hot tub” is recorded/);
  assert.deepEqual(none.blocks[0].actions.map((a) => a.id), ['warranty-home-plan-instead'], 'the home-plan add survives the answer check');
}));

test('a viewer is refused; a refresh never re-opens a typed add', () => withHome(items, 'VIEWER', async () => {
  const result = await invoke('Add a warranty');
  assert.equal(result.reasonCode, 'ASK_PERMISSION_REQUIRED');
  const refreshed = await capabilityInvoke('CAPTURE_WARRANTY_CONFIRM', { userId: 'u1', propertyId: 'p1', message: 'Add a warranty', launchContext: { surface: 'ASK_REFRESH' } });
  assert.notEqual(refreshed.status, 'NEEDS_CONTEXT');
}));

test('prod path: the home-plan offer survives executeOperation, which stamps no household role for a Skill-less operation', async () => {
  const { Prisma } = require('@prisma/client');
  const blank = () => ({ findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0, aggregate: async () => ({ _sum: {}, _count: 0 }), groupBy: async () => [], create: async (a) => a.data, update: async (a) => a.data, upsert: async (a) => a.create });
  const saved = {};
  for (const name of Object.values(Prisma.ModelName)) { const key = name[0].toLowerCase() + name.slice(1); saved[key] = prisma[key]; try { prisma[key] = blank(); } catch {} }
  try { await withHome(items, 'OWNER', async () => {
  const { executeOperation } = require('../../src/services/ask/execution/executeOperation.ts');
  const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
  const message = 'Add a warranty for my hot tub';
  const result = await executeOperation({ userId: 'u1', sessionId: 's1', executionId: 'e1', message, propertyId: 'p1', operation: resolveAskOperation(message) });
  assert.equal(result.reasonCode, 'WARRANTY_ADD_ITEM_NOT_FOUND');
  const [action] = result.blocks[0].actions;
  assert.equal(action?.id, 'warranty-home-plan-instead');
  assert.equal(action.operationId, 'CAPTURE_WARRANTY_CONFIRM');
  assert.equal(action.message, 'Record a home warranty plan.');
  }); } finally { for (const [key, value] of Object.entries(saved)) { try { prisma[key] = value; } catch {} } }
});
