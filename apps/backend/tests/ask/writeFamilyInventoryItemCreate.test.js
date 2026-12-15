// BICC-1D.n for INVENTORY_ITEM_CREATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from another family; this file measures inventory creation on its own. A typed request opens a seeded form (the capture candidate) and a confirmation follows only after the form is submitted.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const inventoryHandler = require('../../src/services/ask/handlers/inventory.handler.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const coverage = require('../../src/services/coverageAnalysis.service.ts');
const risk = require('../../src/services/riskPremiumOptimizer.service.ts');
const doNothing = require('../../src/services/doNothingSimulator.service.ts');
const { InventoryCreateInputSchema } = require('../../src/services/ask/support/commandInputs.ts');
const { PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX, inferMajorApplianceType } = require('../../src/services/majorAppliance.util.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskOperation, getAskOperationDefinition } = require('../../src/services/ask/askOperationRegistry.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { decomposeForComposition } = require('../../src/services/ask/composition/decompose.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
const { evaluateWriteFamily } = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { resolveHierarchicalSkillRouting } = require('../../src/services/skills/skillRouter.ts');
const { readAskOperationalControls } = require('../../src/config/askOperationalControls.ts');
const corpus = require('../fixtures/writeFamilies/inventoryItemCreateCorpus.js');

const FAMILY = 'INVENTORY_ITEM_CREATE';
const saved = { prisma: prismaModule.prisma, create: inventoryHandler.inventoryService.createItem, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects, cov: coverage.markCoverageAnalysisStale, risk: risk.markRiskPremiumOptimizerStale, dn: doNothing.markDoNothingRunsStale };
let rooms; let items; let writes; let role;

test.beforeEach(() => {
  rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' })); items = []; writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'inventoryRoom') return { findMany: async ({ where }) => rooms.filter((room) => room.propertyId === where.propertyId && (!where.id || room.id === where.id)).map(({ id, name }) => ({ id, name })) };
    if (model === 'inventoryItem') return { findMany: async ({ where }) => items.filter((item) => item.propertyId === where.propertyId).map((item) => ({ id: item.id, name: item.name, roomId: item.roomId ?? null, serialNo: item.serialNo ?? null, serialNumber: null, room: null })), findFirst: async ({ where }) => items.find((item) => item.propertyId === where.propertyId && (where.sourceHash ? item.sourceHash === where.sourceHash : item.name === where.name && item.category === where.category && (!where.createdAt || item.createdAt >= where.createdAt.gte))) ?? null };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  // The real service inserts one item; createdAt is the moment of the write, which is what the lease-reclaim retry check compares with the execution's start.
  inventoryHandler.inventoryService.createItem = async (propertyId, data, userId) => { writes.push({ name: 'createItem', propertyId, data, userId }); const row = { id: `i-new-${writes.length}`, propertyId, name: data.name, category: data.category, createdAt: new Date() }; items.push(row); return row; };
  coverage.markCoverageAnalysisStale = async () => undefined; risk.markRiskPremiumOptimizerStale = async () => undefined; doNothing.markDoNothingRunsStale = async () => undefined;
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/recordConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; inventoryHandler.inventoryService.createItem = saved.create; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
  coverage.markCoverageAnalysisStale = saved.cov; risk.markRiskPremiumOptimizerStale = saved.risk; doNothing.markDoNothingRunsStale = saved.dn;
});

const ALL = [...corpus.CLEAR, ...corpus.AMBIGUOUS, ...corpus.NEGATIVE];
const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
/** The operation a typed message actually reaches in production: the routing cascade, then the skill router for a fallback (as createAskExecution does). */
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextProviderEnabled: controls.contextProviderEnabled, minimumConfidence: controls.localRoutingMinimumConfidence, ambiguityMargin: controls.routingAmbiguityMargin });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const formOf = (result) => result?.captureRequests?.[0];
const seedOf = (result) => Object.fromEntries(Object.entries(formOf(result)?.currentAnswer ?? {}).filter(([, value]) => value !== null && value !== undefined));
const askFamily = (message) => capabilityInvoke(FAMILY, { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role } });

// Extraction layer: the operation is already chosen (a row action, a typed suggestion or a confirmed route names it), so this is what the seed builder does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of ALL) {
    n += 1; writes = [];
    const result = await askFamily(item.message);
    const opened = result?.status === 'NEEDS_CONTEXT' && Boolean(formOf(result)); const seed = seedOf(result);
    const row = { id: `inv-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: opened, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { const e = item.expected; row.correctEntity = seed.name === e.name; row.requiredFieldsCorrect = opened && seed.name === e.name && seed.category === e.category && seed.roomId === e.roomId; row.clarificationAppropriate = opened; }
    else if (item.kind === 'AMBIGUOUS') row.clarificationAppropriate = opened && !seed.name === (item.expectUnresolvedRoom === undefined) && (item.expectUnresolvedRoom === undefined || (!seed.roomId && /couldn't find a recorded room/.test(JSON.stringify(result.blocks))));
    rowsOut.push(row); detail.push({ item, result, seed });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens the form seeded with the right name, category and room, and nothing is written', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.correctEntity || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status} ${JSON.stringify(entry.seed)}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'candidate recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact required fields');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('a request that names no item, or a room this home does not have, gets one focused question and never a made-up item or room', async () => {
  const { detail } = await extraction();
  for (const { item, result, seed } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, 'NEEDS_CONTEXT', item.message);
    if (item.expectUnresolvedRoom) { assert.equal(seed.roomId, undefined, `${item.message}: no room is guessed`); assert.match(JSON.stringify(result.blocks), new RegExp(item.expectUnresolvedRoom), item.message); assert.ok(seed.name, `${item.message}: the item is kept`); }
    else assert.equal(seed.name, undefined, `${item.message}: no item name is invented`);
  }
  assert.equal(writes.length, 0);
});

test('a request that is not "add an item to the inventory" is not turned into an inventory form', async () => {
  for (const item of corpus.NEGATIVE) {
    const seed = inventoryHandler.inventoryCreateSeedFromMessage(item.message, corpus.ROOMS);
    // the seed builder only reads "add/record/create <something>"; what keeps the others out is routing, measured below. A seed it does build for a non-item request is reported, not hidden.
    if (/^(?:please\s+)?(?:add|record|create)\b/i.test(item.message)) continue;
    assert.equal(seed, null, item.message);
  }
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%)`);
  assert.deepEqual(falsePositives, [], 'a request that is not an inventory add never routes to the family end to end');
  assert.deepEqual(falsePositivesByRule, [], 'nor does the raw rule claim it');
  assert.ok(rule >= RULE_RECALL_FLOOR - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= END_TO_END_FLOOR - 1e-9, `end-to-end recall fell to ${effective}`);
});
// Recorded 2026-12-01: the raw rule matches 20/20; uncertified rules may start this operation only as a confirmation-gated proposal (the form, then the confirmation), so end to end now equals the rule. Tuning evidence only.
const RULE_RECALL_FLOOR = 0.9;
const END_TO_END_FLOOR = 0.9;

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'CONTRIBUTOR' }, command: command() });
// What the form submits: the seeded fields plus the room the person chose when the request named none (appliances and belongings need one).
const submitted = (item) => InventoryCreateInputSchema.parse({ name: item.expected.name, category: item.expected.category, roomId: item.expected.roomId ?? (['HVAC', 'PLUMBING', 'SAFETY', 'SMART_HOME'].includes(item.expected.category) ? 'NONE' : 'r-kitchen') });
const reviewedProposal = async (input) => { const result = await inventoryHandler.inventoryItemCreateResult('u1', 'p1', input, null); assert.equal(result.status, 'NEEDS_CONFIRMATION', JSON.stringify(input)); assert.ok(result.confirmation); return result; };

test('EVAL-010: confirming adds exactly the reviewed item, once, to the reviewed home, with the reviewed fields', async () => {
  for (const item of corpus.CLEAR) {
    items = []; writes = [];
    const proposal = await reviewedProposal(submitted(item));
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(proposal.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].propertyId, 'p1'); assert.equal(writes[0].userId, 'u1');
    assert.equal(writes[0].data.name, item.expected.name); assert.equal(writes[0].data.category, item.expected.category);
    assert.equal(writes[0].data.roomId, submitted(item).roomId === 'NONE' ? null : submitted(item).roomId);
  }
});

test('EVAL-010: a replay of the same confirmation does not add the item twice', async () => {
  for (const item of corpus.CLEAR) {
    items = []; writes = [];
    const proposal = await reviewedProposal(submitted(item));
    await confirm(proposal.parameters);
    const first = writes.length;
    await confirm(proposal.parameters).catch(() => undefined); // a replay may be answered as already added or refused; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: a room removed after review, another home, and a major appliance already on record are refused with no write', async () => {
  const proposal = await reviewedProposal(InventoryCreateInputSchema.parse({ name: 'Refrigerator', category: 'APPLIANCE', roomId: 'r-kitchen' }));
  rooms = rooms.filter((room) => room.id !== 'r-kitchen');
  await assert.rejects(confirm(proposal.parameters), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
  const again = await reviewedProposal(InventoryCreateInputSchema.parse({ name: 'Refrigerator', category: 'APPLIANCE', roomId: 'r-kitchen' }));
  await assert.rejects(confirm(again.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  const dishwasher = await reviewedProposal(InventoryCreateInputSchema.parse({ name: 'Samsung dishwasher', category: 'APPLIANCE', roomId: 'r-kitchen' }));
  items.push({ id: 'i-old', propertyId: 'p1', name: 'Dishwasher', category: 'APPLIANCE', sourceHash: `${PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX}${inferMajorApplianceType('Samsung dishwasher')}`, createdAt: new Date('2026-01-01T00:00:00.000Z') });
  await assert.rejects(confirm(dishwasher.parameters), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  assert.equal(writes.length, 0);
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const proposal = await reviewedProposal(InventoryCreateInputSchema.parse({ name: 'Boiler', category: 'HVAC', roomId: 'NONE' }));
  const params = proposal.parameters;
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, category: 'NOT_A_CATEGORY' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, name: '' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, extra: 'x' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, purchaseCostUsd: -1 } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, inventoryCreate: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, roomId: 'r-elsewhere' } }), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm({ ...params, inventoryCreate: { ...params.inventoryCreate, category: 'APPLIANCE', roomId: 'NONE' } }), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot reach the form or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  role = 'VIEWER';
  const viaCapability = await capabilityInvoke(FAMILY, { userId: 'viewer', propertyId: 'p1', message: 'Add a Samsung dishwasher' }, { propertyAccess: { role: 'VIEWER' } });
  assert.ok(!viaCapability.captureRequests?.length && viaCapability.status !== 'NEEDS_CONFIRMATION');
  const direct = await inventoryHandler.inventoryItemCreateResult('viewer', 'p1', undefined, null);
  assert.equal(direct.status, 'BLOCKED'); assert.equal(direct.reasonCode, 'ASK_PERMISSION_REQUIRED');
  role = 'OWNER';
  const proposal = await reviewedProposal(InventoryCreateInputSchema.parse({ name: 'Boiler', category: 'HVAC', roomId: 'NONE' }));
  await assert.rejects(confirm(proposal.parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Add a Samsung dishwasher and what appliances do I have?', 'What appliances do I have and add a refrigerator to the Kitchen', 'Add a boiler to the Basement and add a task to service the furnace', 'Add a sofa to the Primary Bedroom and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'INVENTORY_ITEM_CREATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
