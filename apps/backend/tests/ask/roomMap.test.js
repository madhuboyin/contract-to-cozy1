const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { visibleInventoryItemWhere } = require('../../src/services/riskAssetApplicability.ts');

// ASK_COZY_INLINE_WORKSPACE_FRD §11.10 (IW-PRES-019, FRD v1.79): the home record's rooms render as a room map. The
// real PROPERTY_SUMMARY handler runs with the real property-record overview against a fake prisma that answers only
// the room and property reads (every other overview section is then unavailable, which the overview tolerates).

const prismaModule = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const getPropertyContextModule = require('../../src/modules/propertyContext/application/getPropertyContext.ts');
const evaluateModule = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
const { roomMapFacts } = require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');

const originals = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, context: getPropertyContextModule.getPropertyContext, evaluate: evaluateModule.evaluateFeatureContext };
let roomQueries;

const room = (id, overrides = {}) => ({ id, name: `Room ${id}`, type: 'OTHER', floorLevel: null, updatedAt: new Date('2026-09-01T12:00:00Z'), _count: { items: 0, maintenanceTasks: 0 }, ...overrides });

function install(rooms, role = 'OWNER') {
  roomQueries = [];
  const models = {
    inventoryRoom: { findMany: async (args) => { roomQueries.push(args); return rooms; } },
    property: { findUnique: async () => ({ id: 'p1', name: 'Home', address: '1 Main St', city: 'Town', state: 'NJ', zipCode: '08000', dwellingType: 'SINGLE_FAMILY', propertyUse: null, occupancyStatus: null, propertySize: null, yearBuilt: 1990, bedrooms: 3, bathrooms: 2, heatingType: null, coolingType: null, roofType: null, updatedAt: new Date('2026-09-01T12:00:00Z') }) },
  };
  prismaModule.prisma = new Proxy({}, {
    get(_target, model) {
      if (model === 'then') return undefined;
      // Any other overview read rejects, and the overview marks that section unavailable.
      if (!models[model]) return new Proxy({}, { get: (_t, method) => async () => { throw new Error(`Unexpected prisma.${String(model)}.${String(method)} call`); } });
      return models[model];
    },
  });
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
  getPropertyContextModule.getPropertyContext = async () => { throw new Error('not needed'); };
  evaluateModule.evaluateFeatureContext = async () => ({ contextVersion: 'ctx-1', requirements: [] });
}

test.afterEach(() => {
  prismaModule.prisma = originals.prisma;
  propertyAccess.resolvePropertyAccess = originals.access;
  getPropertyContextModule.getPropertyContext = originals.context;
  evaluateModule.evaluateFeatureContext = originals.evaluate;
});

// Property Summary P-2: rooms are reachable only through an explicit focused room question now, never embedded in the vague overview.
const invoke = (role = 'OWNER', message = 'Show me my home by room') => capabilityInvoke('PROPERTY_SUMMARY', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role, userId: 'u1', propertyId: 'p1' } });
const roomsBlock = (result) => result.blocks.find((block) => block.id === 'property-rooms');
// What production hands the answer checker: executeOperation stamps the household role (PROPERTY_SUMMARY has a Skill), without which every
// `add-…` action reads as an unauthorised write (UNLISTED_ACTION_RETAINED). `route` mirrors createAskExecution: a deterministic rule skips the
// relevance check; a classifier route does not, and the room map must still win it (review 2026-12-17).
const checkLikeProduction = (question, result, route = {}) => validateAskAnswerTrustPipeline({
  question, operationId: 'PROPERTY_SUMMARY', propertyId: 'p1', semanticEnabled: true, ...route,
  result: attachAskAuthoritativeSourceEvidence({ ...result, parameters: { ...(result.parameters ?? {}), audiencePresentation: { householdRole: 'OWNER' } } }, [completedAskAuthoritativeSourceEvidence('PROPERTY_SUMMARY')]),
});

test('room tile facts: recorded items and open maintenance tasks, singular and plural, nothing when no task is open', () => {
  assert.deepEqual(roomMapFacts({ items: 7, maintenanceTasks: 2 }), { countLabel: '7 items', badgeLabel: '2 open tasks' });
  assert.deepEqual(roomMapFacts({ items: 1, maintenanceTasks: 1 }), { countLabel: '1 item', badgeLabel: '1 open task' });
  assert.deepEqual(roomMapFacts({ items: 0, maintenanceTasks: 0 }), { countLabel: 'No items yet', badgeLabel: null });
  assert.deepEqual(roomMapFacts(undefined), { countLabel: 'No items yet', badgeLabel: null });
});

test('the overview reads floor level, item counts and only pending or in-progress tasks, in the page\'s room order', async () => {
  install([room('kitchen')]);
  await invoke();
  assert.equal(roomQueries.length, 1);
  const [query] = roomQueries;
  assert.deepEqual(query.where, { propertyId: 'p1' });
  assert.deepEqual(query.orderBy, [{ sortOrder: 'asc' }, { name: 'asc' }]);
  assert.equal(query.select.floorLevel, true);
  assert.deepEqual(query.select._count, { select: { items: { where: visibleInventoryItemWhere() }, maintenanceTasks: { where: { status: { in: ['PENDING', 'IN_PROGRESS'] } } } } });
});

test('the rooms list declares the room map with each room\'s floor, item count and open-task badge', async () => {
  install([
    room('kitchen', { name: 'Kitchen', type: 'KITCHEN', floorLevel: 0, _count: { items: 7, maintenanceTasks: 2 } }),
    room('primary', { name: 'Primary bedroom', type: 'BEDROOM', floorLevel: 1, _count: { items: 3, maintenanceTasks: 0 } }),
    room('garage', { name: 'Garage', type: 'GARAGE', _count: { items: 1, maintenanceTasks: 1 } }),
  ]);
  const result = await invoke();
  const block = roomsBlock(result);
  assert.deepEqual(block.presentation, { pattern: 'ROOM_MAP', focused: true });
  const items = block.sections[0].items;
  assert.deepEqual(items.map((item) => [item.id, item.floorLevel, item.countLabel, item.badgeLabel ?? null, item.tone ?? null]), [
    ['kitchen', 0, '7 items', '2 open tasks', 'CAUTION'],
    ['primary', 1, '3 items', null, null],
    ['garage', null, '1 item', '1 open task', 'CAUTION'],
  ]);
  assert.deepEqual(items[0].meta, ['Kitchen', '7 items', '2 open tasks', 'Updated Sep 1, 2026']);
  // Adding an item is its own declaration (first), separate from the room corrections that follow it.
  assert.equal(items[0].actions[0].operationId, 'INVENTORY_ITEM_CREATE');
  assert.equal(items[0].actions[0].label, 'Add an item');
  assert.deepEqual(items[0].actions.slice(1).map((action) => action.operationId), items[0].actions.slice(1).map(() => 'ROOM_RENAME'));
  assert.equal(block.description, 'Select a room in your home to see its items, open maintenance and saved details, or to change its name, type or floor.');
  AskPresentationBlockSchema.parse(block);
});

test('with no floor recorded the map stays, with a hint that says how to set one only to someone who can', async () => {
  install([room('kitchen', { name: 'Kitchen' }), room('den', { name: 'Den' })]);
  const owner = roomsBlock(await invoke());
  assert.deepEqual(owner.presentation, { pattern: 'ROOM_MAP', focused: true });
  assert.match(owner.description, /Floors aren't recorded yet; open a room to set its floor\.$/);
  install([room('kitchen', { name: 'Kitchen' })], 'VIEWER');
  const viewer = roomsBlock(await invoke('VIEWER'));
  assert.match(viewer.description, /Floors aren't recorded yet\.$/);
  assert.deepEqual(viewer.sections[0].items[0].actions, [], 'a viewer gets an explicit empty declaration, so the detail can explain who can add');
  install([]);
  const none = roomsBlock(await invoke());
  assert.doesNotMatch(none.description, /Floors/);
});

test('the production answer checker keeps a conversational room-map answer intact with semantic relevance enabled', async () => {
  install([room('kitchen', { name: 'KITCHEN_MAIN', floorLevel: 0, _count: { items: 2, maintenanceTasks: 1 } }), room('den', { name: 'Den', floorLevel: 1 })]);
  const result = await invoke('OWNER', 'Show me my home by room');
  assert.deepEqual(result.blocks.map((block) => block.id), ['property-summary', 'property-rooms']);
  assert.equal(result.blocks[0].title, '2 rooms recorded');
  assert.equal(result.blocks[0].body, 'Select a room to see its items, or add the first item to an empty room.');
  assert.deepEqual(result.blocks[0].actions, []);
  assert.equal(result.followUp, null, 'Property Summary always declines a handoff');
  assert.deepEqual(result.suggestions, []);
  assert.deepEqual(result.captureRequests, []);
  // Production routes this deterministically (DET_PROPERTY_SUMMARY_04), which skips the relevance check.
  const deterministic = checkLikeProduction('Show me my home by room', result, { routedDeterministically: true });
  assert.equal(deterministic.result.status, result.status, JSON.stringify(deterministic.trust.reasonCodes));
  assert.equal(deterministic.semantic, null);
  // A classifier route keeps the relevance check, and the room answer must not lose it to the inventory lookup.
  const checked = checkLikeProduction('Show me my home by room', result);
  assert.equal(checked.result.status, result.status, JSON.stringify(checked.trust.reasonCodes));
  const block = roomsBlock(checked.result);
  assert.deepEqual(block.presentation, { pattern: 'ROOM_MAP', focused: true });
  assert.deepEqual(block.actions.map((action) => action.label), ['Add a room']);
  assert.deepEqual(block.sections[0].items.map((item) => [item.title, item.badgeLabel ?? null]), [['KITCHEN_MAIN', '1 open task'], ['Den', null]]);
  assert.ok(!checked.semantic.reasonCodes.includes('ANSWER_FAVORS_DIFFERENT_OPERATION'), JSON.stringify(checked.semantic.reasonCodes));
});

test('the receipt suggestion "Show my rooms" returns the focused room map without clarification', async () => {
  install([room('primary', { name: 'Primary bedroom', type: 'BEDROOM', floorLevel: 1 })]);
  const result = await invoke('OWNER', 'Show my rooms');
  for (const route of [{ routedDeterministically: true }, {}]) {
    const checked = checkLikeProduction('Show my rooms', result, route);
    assert.equal(checked.result.status, result.status, `answer trust must preserve the canonical room result (${JSON.stringify(route)}): ${JSON.stringify(checked.trust.reasonCodes)}`);
    assert.equal(checked.result.clarification, undefined);
    assert.deepEqual(checked.result.blocks.map((block) => block.id), ['property-summary', 'property-rooms']);
  }
  const checked = checkLikeProduction('Show my rooms', result);
  assert.equal(checked.result.clarification, undefined);
  assert.deepEqual(checked.result.blocks.map((block) => block.id), ['property-summary', 'property-rooms']);
  assert.equal(checked.result.blocks[0].title, '1 room recorded');
  assert.deepEqual(roomsBlock(checked.result).sections[0].items.map((item) => item.title), ['Primary bedroom']);
});

// Review 2026-12-16: "What rooms do I have?" was routed to PROPERTY_SUMMARY but answered with the generic home summary, because the
// handler kept its own narrower room wording. Both now read support/roomSummaryIntent.ts; these run the exact phrases through both.
const { resolveAskOperation, ruleIdOfResolution } = require('../../src/services/ask/askOperationRegistry.ts');
for (const message of ['What rooms do I have?', 'Which rooms do we have?', 'What rooms are in my home?', 'Show my rooms', 'Show me my home by room']) {
  test(`"${message}" routes to PROPERTY_SUMMARY and the real handler answers with the focused room map`, async () => {
    if (message !== 'Show me my home by room') {
      const routed = resolveAskOperation(message);
      assert.equal(routed.operationId, 'PROPERTY_SUMMARY', message);
      // The room rule has its own id; it once reused DET_PROPERTY_SUMMARY_02, which blocked regenerating the fast-path manifest.
      assert.equal(ruleIdOfResolution(routed), 'DET_PROPERTY_SUMMARY_04', message);
    }
    install([
      room('office', { name: 'Home Office', type: 'OFFICE', _count: { items: 0, maintenanceTasks: 0 } }),
      room('kitchen', { name: 'Kitchen', type: 'KITCHEN', _count: { items: 4, maintenanceTasks: 0 } }),
    ]);
    const result = await invoke('OWNER', message);
    assert.deepEqual(result.blocks.map((block) => block.id), ['property-summary', 'property-rooms'], message);
    assert.equal(result.blocks[0].title, '2 rooms recorded');
    const block = roomsBlock(result);
    assert.deepEqual(block.sections[0].items.map((item) => [item.title, item.countLabel]), [['Home Office', 'No items yet'], ['Kitchen', '4 items']]);
    assert.deepEqual(block.actions.map((action) => action.label), ['Add a room']);
    assert.equal(block.sections[0].items[0].actions[0].label, 'Add first item');
  });
}

test('every room-summary question the router claims is a room-map question for the handler (shared predicate)', () => {
  const { ROOM_SUMMARY_PATTERN, isRoomSummaryRequest } = require('../../src/services/ask/support/roomSummaryIntent.ts');
  for (const message of ['What rooms do I have?', 'which rooms are recorded for my house', 'list our rooms', 'How many rooms are in my home?']) {
    assert.ok(ROOM_SUMMARY_PATTERN.test(message), message);
    assert.ok(isRoomSummaryRequest(message), message);
  }
  assert.equal(isRoomSummaryRequest('Give me a summary of my home'), false);
});

test('a viewer sees the rooms with item counts, no add or correction actions, and the reason', async () => {
  install([room('office', { name: 'Home Office', _count: { items: 0, maintenanceTasks: 0 } })], 'VIEWER');
  const result = await invoke('VIEWER', 'What rooms do I have?');
  assert.match(result.blocks[0].body, /Only an owner or contributor can add items\.$/);
  const block = roomsBlock(result);
  assert.deepEqual(block.actions, []);
  assert.deepEqual(block.sections[0].items[0].actions, []);
});

test('the room-map answer with add-item row actions parses with the response schema (row actions may not be START_WORKFLOW)', async () => {
  install([room('office', { name: 'Home Office', _count: { items: 0, maintenanceTasks: 0 } })]);
  const result = await invoke('OWNER', 'What rooms do I have?');
  for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
  const add = roomsBlock(result).sections[0].items[0].actions.find((action) => action.operationId === 'INVENTORY_ITEM_CREATE');
  assert.deepEqual([add.id, add.interactionType, add.message], ['add-inventory-item', 'CONVERSATION_CONTINUE', 'Add an item to my home inventory.']);
});
