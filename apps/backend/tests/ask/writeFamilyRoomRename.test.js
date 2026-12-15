// BICC-1D.n for ROOM_RENAME (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from another family; this file measures room renaming on its own. A typed rename opens a review card (the proposal) and the room changes only after the card is confirmed.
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
const { roomRenameRequestFromMessage } = require('../../src/services/ask/support/roomRenameSeed.ts');
const corpus = require('../fixtures/writeFamilies/roomRenameCorpus.js');

const FAMILY = 'ROOM_RENAME';
const saved = { prisma: prismaModule.prisma, updateRoom: inventoryHandler.inventoryService.updateRoom, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects, cov: coverage.markCoverageAnalysisStale, risk: risk.markRiskPremiumOptimizerStale, dn: doNothing.markDoNothingRunsStale };
let rooms; let writes; let role;

test.beforeEach(() => {
  rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' })); writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'inventoryRoom') return {
      findMany: async ({ where }) => rooms.filter((room) => room.propertyId === where.propertyId),
      count: async ({ where }) => rooms.filter((room) => room.propertyId === where.propertyId).length,
      findFirst: async ({ where }) => rooms.find((room) => room.propertyId === where.propertyId && (!where.id || (typeof where.id === 'string' ? room.id === where.id : room.id !== where.id.not)) && (!where.name || room.name === where.name)) ?? null,
    };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  inventoryHandler.inventoryService.updateRoom = async (propertyId, roomId, patch) => {
    writes.push({ name: 'updateRoom', propertyId, roomId, patch });
    const row = rooms.find((room) => room.id === roomId && room.propertyId === propertyId); Object.assign(row, patch);
    return row;
  };
  coverage.markCoverageAnalysisStale = async () => undefined; risk.markRiskPremiumOptimizerStale = async () => undefined; doNothing.markDoNothingRunsStale = async () => undefined;
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/recordConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; inventoryHandler.inventoryService.updateRoom = saved.updateRoom; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
  coverage.markCoverageAnalysisStale = saved.cov; risk.markRiskPremiumOptimizerStale = saved.risk; doNothing.markDoNothingRunsStale = saved.dn;
});

const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
/** The operation a typed message actually reaches in production: the routing cascade, then the skill router for a fallback (as createAskExecution does). */
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextPresent: true });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const askFamily = (message, launchContext) => capabilityInvoke(FAMILY, { userId: 'u1', propertyId: 'p1', message, ...(launchContext ? { launchContext } : {}) }, { propertyAccess: { role } });
const proposalOf = (result) => ({ roomId: result?.parameters?.roomRename?.roomId, field: result?.parameters?.roomRename?.field, value: result?.parameters?.roomRename?.value, cardValue: result?.confirmation?.editableFields?.[0]?.value });

// Extraction layer: the operation is already chosen, so this is what the handler does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of [...corpus.CLEAR, ...corpus.AMBIGUOUS]) {
    n += 1; writes = [];
    const result = await askFamily(item.message);
    const proposed = result?.status === 'NEEDS_CONFIRMATION'; const got = proposalOf(result);
    const row = { id: `rren-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: proposed, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { const e = item.expected; row.correctEntity = got.roomId === e.roomId; row.requiredFieldsCorrect = proposed && got.roomId === e.roomId && got.field === e.field && got.value === e.value && got.cardValue === e.value; row.clarificationAppropriate = proposed; }
    else { row.clarificationAppropriate = result?.status === 'NEEDS_ENTITY' && !proposed; row.wrongEntityEffect = proposed; }
    rowsOut.push(row); detail.push({ item, result, got });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens a review card for the right room, field and pre-filled value, and nothing is written', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.correctEntity || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status} ${JSON.stringify(entry.got)}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact room, field and value');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('a request whose room cannot be told from the words gets one focused question with the recorded rooms, never a guessed room or a card', async () => {
  const { detail } = await extraction();
  for (const { item, result } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, 'NEEDS_ENTITY', item.message);
    assert.equal(result.confirmation, undefined, `${item.message}: no card`);
    assert.equal(result.parameters?.roomRename, undefined, `${item.message}: no proposal parameters`);
    // A named kind with several rooms ("the bedroom": Guest Room and Primary Bedroom) offers just those (browser run 2026-12-14, RI-15); otherwise every recorded room.
    if (/\bbedroom\b/i.test(item.message)) assert.deepEqual(result.blocks[0].sections[0].items.map((row) => row.id), ['r-guest', 'r-primary'], item.message);
    else assert.match(JSON.stringify(result.blocks), /Kitchen/, `${item.message}: the recorded rooms are offered`);
  }
  assert.equal(writes.length, 0);
});

test('the parser separates which room from the new name, and never invents a name', () => {
  assert.deepEqual(roomRenameRequestFromMessage('Rename the Primary Bedroom to Primary Bedroom Suite'), { subject: 'Rename the Primary Bedroom', newName: 'Primary Bedroom Suite' });
  assert.equal(roomRenameRequestFromMessage('Rename the guest room to den, please').newName, 'Den');
  assert.equal(roomRenameRequestFromMessage('Rename the guest room').newName, null);
  assert.equal(roomRenameRequestFromMessage('Rename the guest room to').newName, null);
  assert.equal(roomRenameRequestFromMessage(`Rename the guest room to ${'x'.repeat(81)}`).newName, null);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  const missed = clear.filter((item) => effectiveOperation(item.message) !== FAMILY).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%); missed: ${JSON.stringify(missed)}`);
  assert.deepEqual(falsePositives, [], 'a request that is not a room rename never routes to the family end to end');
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
// The review card pre-fills the stated name; a request that states none opens with the current name, so the person types the new one into the card (the confirmation edit).
const reviewed = async (message, newValue) => {
  const result = await askFamily(message); assert.equal(result.status, 'NEEDS_CONFIRMATION', message);
  const parameters = newValue === undefined ? result.parameters : { ...result.parameters, roomRename: { ...result.parameters.roomRename, value: newValue } };
  return { result, parameters };
};

test('EVAL-010: confirming renames exactly the reviewed room, once, in the reviewed home, with the reviewed name', async () => {
  for (const item of corpus.CLEAR.filter((entry) => entry.expected.value !== corpus.ROOMS.find((room) => room.id === entry.expected.roomId).name)) {
    rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' })); writes = [];
    const { parameters } = await reviewed(item.message);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.deepEqual(writes[0], { name: 'updateRoom', propertyId: 'p1', roomId: item.expected.roomId, patch: { name: item.expected.value } });
  }
});

test('EVAL-010: a name typed into the card for a request that stated none is the name written; confirming the unchanged current name writes nothing', async () => {
  const { parameters } = await reviewed('Rename the guest room', 'Nursery');
  await confirm(parameters);
  assert.deepEqual(writes.map((w) => w.patch), [{ name: 'Nursery' }]);
  writes = []; rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
  const unchanged = await reviewed('Rename the guest room');
  await confirm(unchanged.parameters);
  assert.equal(writes.length, 0, 'no new name, no write');
});

test('EVAL-010: a replay of the same confirmation does not write twice', async () => {
  for (const item of corpus.CLEAR.slice(0, 11)) {
    rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' })); writes = [];
    const { parameters } = await reviewed(item.message);
    await confirm(parameters);
    const first = writes.length;
    await confirm(parameters).catch(() => undefined); // a replay may be answered as already renamed or refused; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: a name another room already has, a room changed or removed after review, and a confirmation bound to another home are refused with no write', async () => {
  const taken = await reviewed('Rename the guest room to Kitchen');
  await assert.rejects(confirm(taken.parameters), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  const changed = await reviewed('Rename the guest room to Den');
  rooms.find((room) => room.id === 'r-guest').updatedAt = new Date('2026-08-20T00:00:00.000Z');
  await assert.rejects(confirm(changed.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
  const removed = await reviewed('Rename the guest room to Den');
  rooms = rooms.filter((room) => room.id !== 'r-guest');
  await assert.rejects(confirm(removed.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  rooms = corpus.ROOMS.map((room) => ({ ...room, propertyId: 'p1' }));
  const elsewhere = await reviewed('Rename the guest room to Den');
  await assert.rejects(confirm(elsewhere.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const { parameters } = await reviewed('Rename the guest room to Den');
  const bad = (roomRename) => ({ ...parameters, roomRename });
  await assert.rejects(confirm(bad({ ...parameters.roomRename, value: '' })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad({ ...parameters.roomRename, value: 'x'.repeat(81) })), (error) => ['ASK_INVALID_CONFIRMATION_EDIT', 'ASK_CONFIRMATION_NOT_ACTIVE'].includes(error.code));
  await assert.rejects(confirm(bad({ ...parameters.roomRename, field: 'colour' })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad({ ...parameters.roomRename, extra: 'x' })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad({ ...parameters.roomRename, roomId: '' })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad({ ...parameters.roomRename, field: 'type', value: 'NOT_A_TYPE' })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad({ ...parameters.roomRename, field: 'floorLevel', value: '99' })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad(undefined)), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot get a card or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  const { parameters } = await reviewed('Rename the guest room to Den');
  role = 'VIEWER';
  const viaCapability = await askFamily('Rename the guest room to Den');
  assert.equal(viaCapability.status, 'BLOCKED'); assert.equal(viaCapability.reasonCode, 'ASK_PERMISSION_REQUIRED'); assert.equal(viaCapability.confirmation, undefined);
  await assert.rejects(confirm(parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Rename the guest room to Den and what rooms do I have?', 'What rooms do I have and rename the Garage to Workshop', 'Rename the Kitchen to Galley and add a task to service the furnace', 'Rename the basement to Rec Room and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'ROOM_RENAME']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});

test('browser re-run 2026-12-15 (RI-14): renaming a room that is gone to a name another room has never proposes renaming that room to itself', async () => {
  rooms = rooms.filter((room) => room.id !== 'r-guest');
  const result = await askFamily('Rename the guest room to Kitchen.');
  assert.notEqual(result.status, 'NEEDS_CONFIRMATION');
  assert.equal(result.parameters?.roomRename, undefined);
  assert.equal(writes.length, 0);
});
