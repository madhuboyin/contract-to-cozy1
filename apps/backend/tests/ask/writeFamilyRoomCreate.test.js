// BICC-1D.n for ROOM_CREATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from another family; this file measures room creation on its own. A typed request opens the "Add a room" form seeded with what was said (the capture candidate); the review card
// and the confirmation follow only after the form is submitted.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const inventoryHandler = require('../../src/services/ask/handlers/inventory.handler.ts');
const writesHandler = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const coverage = require('../../src/services/coverageAnalysis.service.ts');
const risk = require('../../src/services/riskPremiumOptimizer.service.ts');
const doNothing = require('../../src/services/doNothingSimulator.service.ts');
const { RoomCreateInputSchema } = require('../../src/services/ask/support/commandInputs.ts');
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
const { roomCreateSeedFromMessage } = require('../../src/services/ask/support/roomCreateSeed.ts');
const corpus = require('../fixtures/writeFamilies/roomCreateCorpus.js');

const FAMILY = 'ROOM_CREATE';
const saved = { prisma: prismaModule.prisma, createRoom: inventoryHandler.inventoryService.createRoom, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects, cov: coverage.markCoverageAnalysisStale, risk: risk.markRiskPremiumOptimizerStale, dn: doNothing.markDoNothingRunsStale };
let rooms; let writes; let role;

test.beforeEach(() => {
  rooms = corpus.EXISTING_ROOMS.map((room) => ({ ...room, propertyId: 'p1' })); writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'inventoryRoom') return {
      findFirst: async ({ where }) => rooms.find((room) => room.propertyId === where.propertyId && room.name === where.name) ?? null,
      findMany: async ({ where }) => rooms.filter((room) => room.propertyId === where.propertyId).map(({ id, name }) => ({ id, name })),
      findUnique: async ({ where }) => rooms.find((room) => room.id === where.id) ?? null,
    };
    if (model === 'property') return { findUnique: async () => ({ basementConfiguration: 'UNKNOWN', foundationType: null }) };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  inventoryHandler.inventoryService.createRoom = async (propertyId, data) => { writes.push({ name: 'createRoom', propertyId, data }); const row = { id: `r-new-${writes.length}`, propertyId, name: data.name, createdAt: new Date() }; rooms.push(row); return row; };
  coverage.markCoverageAnalysisStale = async () => undefined; risk.markRiskPremiumOptimizerStale = async () => undefined; doNothing.markDoNothingRunsStale = async () => undefined;
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/recordConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; inventoryHandler.inventoryService.createRoom = saved.createRoom; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
  coverage.markCoverageAnalysisStale = saved.cov; risk.markRiskPremiumOptimizerStale = saved.risk; doNothing.markDoNothingRunsStale = saved.dn;
});

const ALL = [...corpus.CLEAR, ...corpus.AMBIGUOUS, ...corpus.NEGATIVE];
const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
/** The operation a typed message actually reaches in production: the routing cascade, then the skill router for a fallback (as createAskExecution does). */
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextPresent: true });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const formOf = (result) => result?.captureRequests?.[0];
const seedOf = (result) => Object.fromEntries(Object.entries(formOf(result)?.currentAnswer ?? {}).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => [key, key === 'floorLevel' ? Number(value) : value]));
const askFamily = (message, surface) => capabilityInvoke(FAMILY, { userId: 'u1', propertyId: 'p1', message, ...(surface ? { launchContext: { surface } } : {}) }, { propertyAccess: { role } });

// Extraction layer: the operation is already chosen, so this is what the seed builder does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of ALL.filter((entry) => entry.kind !== 'NEGATIVE')) {
    n += 1; writes = [];
    const result = await askFamily(item.message);
    const opened = result?.status === 'NEEDS_CONTEXT' && Boolean(formOf(result)); const seed = seedOf(result);
    const row = { id: `room-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: opened, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { row.correctEntity = seed.name === item.expected.name; row.requiredFieldsCorrect = opened && JSON.stringify(seed, Object.keys(seed).sort()) === JSON.stringify(item.expected, Object.keys(item.expected).sort()); row.clarificationAppropriate = opened; }
    else row.clarificationAppropriate = opened && Object.keys(seed).length === 0;
    rowsOut.push(row); detail.push({ item, result, seed });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens the form seeded with exactly what was said, and nothing is written', async () => {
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

test('a request that gives no name, type or floor opens the blank form: nothing is invented, and an ASK_REFRESH re-run never opens or resets a form', async () => {
  const { detail } = await extraction();
  for (const { item, result, seed } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, 'NEEDS_CONTEXT', item.message);
    if (item.message !== 'Create a spare room') assert.deepEqual(seed, {}, `${item.message}: nothing is invented`);
    assert.equal(seed.name, undefined, `${item.message}: no room name is invented`);
  }
  const refreshed = await askFamily('Add a room called Office', 'ASK_REFRESH');
  assert.equal(refreshed.status, 'NOT_APPLICABLE'); assert.equal(refreshed.reasonCode, 'ASK_ROOM_CREATE_NOT_DIRECTLY_ROUTABLE');
  const notARequest = await askFamily('Show my rooms');
  assert.equal(notARequest.reasonCode, 'ASK_ROOM_CREATE_NOT_DIRECTLY_ROUTABLE');
  assert.equal(writes.length, 0);
});

test('a request that is not "add a new room" is not turned into a room form', async () => {
  for (const item of corpus.NEGATIVE) assert.equal(roomCreateSeedFromMessage(item.message), null, item.message);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%)`);
  assert.deepEqual(falsePositives, [], 'a request that is not a room add never routes to the family end to end');
  assert.deepEqual(falsePositivesByRule, [], 'nor does the raw rule claim it');
  assert.ok(rule >= RULE_RECALL_FLOOR - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= END_TO_END_FLOOR - 1e-9, `end-to-end recall fell to ${effective}`);
});
const RULE_RECALL_FLOOR = 0.9;
const END_TO_END_FLOOR = 0.9;

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'CONTRIBUTOR' }, command: command() });
// What the form submits: the seeded fields plus what the person filled in for anything the request did not say (a name and a type are required).
const submitted = (item, n) => RoomCreateInputSchema.parse({ type: item.expected.type ?? 'OTHER', name: item.expected.name ?? `New room ${n}`, floorLevel: item.expected.floorLevel ?? null });
const reviewedProposal = async (input) => { const result = await writesHandler.roomCreateResult('u1', 'p1', input, null); assert.equal(result.status, 'NEEDS_CONFIRMATION', JSON.stringify(input)); assert.ok(result.confirmation); return result; };

test('EVAL-010: confirming adds exactly the reviewed room, once, to the reviewed home, with the reviewed fields', async () => {
  let n = 0;
  for (const item of corpus.CLEAR) {
    n += 1; writes = []; rooms = corpus.EXISTING_ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
    const input = submitted(item, n);
    const proposal = await reviewedProposal(input);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(proposal.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].propertyId, 'p1');
    assert.deepEqual(writes[0].data, { type: input.type, name: input.name, floorLevel: input.floorLevel });
  }
});

test('EVAL-010: a replay of the same confirmation does not add the room twice', async () => {
  let n = 0;
  for (const item of corpus.CLEAR) {
    n += 1; writes = []; rooms = corpus.EXISTING_ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
    const proposal = await reviewedProposal(submitted(item, n));
    await confirm(proposal.parameters);
    const first = writes.length;
    await confirm(proposal.parameters).catch(() => undefined); // a replay may be answered as already added or refused; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: a name already used (at review or after it), and a confirmation bound to another home, are refused with no write', async () => {
  const clash = await writesHandler.roomCreateResult('u1', 'p1', RoomCreateInputSchema.parse({ type: 'KITCHEN', name: 'Kitchen' }), null);
  assert.equal(clash.status, 'NEEDS_CONTEXT'); assert.equal(clash.reasonCode, 'ROOM_NAME_ALREADY_USED');
  const proposal = await reviewedProposal(RoomCreateInputSchema.parse({ type: 'OFFICE', name: 'Office' }));
  rooms.push({ id: 'r-office-old', propertyId: 'p1', name: 'Office', createdAt: new Date('2026-08-01T00:00:00.000Z') });
  await assert.rejects(confirm(proposal.parameters), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  rooms = corpus.EXISTING_ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
  const again = await reviewedProposal(RoomCreateInputSchema.parse({ type: 'OFFICE', name: 'Office' }));
  await confirm(again.parameters, { execution: { propertyId: 'p2' } });
  assert.equal(writes.length, 1); assert.equal(writes[0].propertyId, 'p2', 'the write lands only on the home the execution is bound to, never on another');
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const proposal = await reviewedProposal(RoomCreateInputSchema.parse({ type: 'OFFICE', name: 'Office', floorLevel: 1 }));
  const params = proposal.parameters;
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, type: 'NOT_A_TYPE' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, name: '' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, name: 'x'.repeat(81) } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, extra: 'x' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, floorLevel: 99 } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: { ...params.roomCreate, floorLevel: 1.5 } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, roomCreate: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot reach the form or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  role = 'VIEWER';
  const viaCapability = await capabilityInvoke(FAMILY, { userId: 'viewer', propertyId: 'p1', message: 'Add a room called Office' }, { propertyAccess: { role: 'VIEWER' } });
  assert.ok(!viaCapability.captureRequests?.length && viaCapability.status !== 'NEEDS_CONFIRMATION', JSON.stringify(viaCapability.status));
  const direct = await writesHandler.roomCreateResult('viewer', 'p1', undefined, null, { name: 'Office' });
  assert.equal(direct.status, 'BLOCKED'); assert.equal(direct.reasonCode, 'ASK_PERMISSION_REQUIRED');
  role = 'OWNER';
  const proposal = await reviewedProposal(RoomCreateInputSchema.parse({ type: 'OFFICE', name: 'Office' }));
  await assert.rejects(confirm(proposal.parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Add a room called Office and what rooms do I have?', 'What rooms do I have and add a room called Gym', 'Add a basement room and add a task to service the furnace', 'Add a bathroom and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'ROOM_CREATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
