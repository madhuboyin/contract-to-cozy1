// BICC-1D.n for PROPERTY_PURCHASE_DATE_SET (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from another family; this file measures recording the purchase date on its own. A typed request opens the purchase-date form (the proposal), with the stated date filled in;
// the review card follows only after the form is submitted, and the date is saved only after that card is confirmed.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const settingsHandler = require('../../src/services/ask/handlers/homeSettingsWrites.handler.ts');
const financing = require('../../src/services/financing.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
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
const { purchaseDateSeedFromMessage } = require('../../src/services/ask/support/purchaseDateSeed.ts');
const corpus = require('../fixtures/writeFamilies/purchaseDateCorpus.js');

const FAMILY = 'PROPERTY_PURCHASE_DATE_SET';
const saved = { prisma: prismaModule.prisma, upsertProfile: financing.upsertProfile, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects };
let recorded; let writes; let role;

test.beforeEach(() => {
  recorded = { p1: null, p2: null }; writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'propertyFinancingProfile') return { findUnique: async ({ where }) => (recorded[where.propertyId] ? { purchaseDate: new Date(`${recorded[where.propertyId]}T12:00:00.000Z`) } : null) };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  financing.upsertProfile = async (propertyId, data) => { writes.push({ name: 'upsertProfile', propertyId, data }); recorded[propertyId] = data.purchaseDate.slice(0, 10); return {}; };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/homeSettingsWrites.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; financing.upsertProfile = saved.upsertProfile; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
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
const seededDate = (result) => result?.captureRequests?.[0]?.currentAnswer?.purchaseDate?.value ?? null;

async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of [...corpus.CLEAR, ...corpus.AMBIGUOUS]) {
    n += 1; writes = [];
    const result = await askFamily(item.message);
    const opened = result?.status === 'NEEDS_CONTEXT' && Boolean(result.captureRequests?.[0]); const got = seededDate(result);
    const row = { id: `pd-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: opened, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { row.correctEntity = got === item.expected.purchaseDate; row.requiredFieldsCorrect = opened && got === item.expected.purchaseDate; row.clarificationAppropriate = opened; }
    else row.clarificationAppropriate = opened && got === null;
    rowsOut.push(row); detail.push({ item, result, got });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens the form with exactly the stated date (or blank when none), and nothing is written', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.correctEntity || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status} ${entry.got}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact stated date');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('a date that is in the future, not a real day, or not a date opens the blank form: nothing is invented; a refresh or a non-purchase-date message never opens a form', async () => {
  const { detail } = await extraction();
  for (const { item, result, got } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) { assert.equal(result.status, 'NEEDS_CONTEXT', item.message); assert.equal(got, null, `${item.message}: no date is invented`); }
  const refreshed = await askFamily('Set my purchase date to 2020-03-01', { surface: 'ASK_REFRESH' });
  assert.equal(refreshed.reasonCode, 'ASK_PURCHASE_DATE_NOT_DIRECTLY_ROUTABLE'); assert.equal(refreshed.captureRequests, undefined);
  assert.equal((await askFamily('Show my financing profile')).reasonCode, 'ASK_PURCHASE_DATE_NOT_DIRECTLY_ROUTABLE');
  assert.equal(writes.length, 0);
});

test('with a date already recorded, a typed request that states none opens the form showing the recorded date, and one that states a date replaces what is shown', async () => {
  recorded.p1 = '2018-05-05';
  assert.equal(seededDate(await askFamily('Change the purchase date')), '2018-05-05');
  assert.equal(seededDate(await askFamily('Change the purchase date to 2020-03-01')), '2020-03-01');
  assert.equal(writes.length, 0);
});

test('a request that is not "record the home\'s purchase date" is not turned into a purchase-date form', () => {
  for (const item of corpus.NEGATIVE) assert.equal(purchaseDateSeedFromMessage(item.message), null, item.message);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  const missed = clear.filter((item) => effectiveOperation(item.message) !== FAMILY).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%); missed: ${JSON.stringify(missed)}`);
  assert.deepEqual(falsePositives, [], 'a request that is not a purchase-date record never routes to the family end to end');
  assert.deepEqual(falsePositivesByRule, [], 'nor does the raw rule claim it');
  assert.ok(rule >= 0.9 - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= 0.9 - 1e-9, `end-to-end recall fell to ${effective}`);
});

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'OWNER' }, command: command() });
const reviewed = async (purchaseDate) => { const card = await settingsHandler.purchaseDateResult('u1', 'p1', { purchaseDate }, null); assert.equal(card.status, 'NEEDS_CONFIRMATION', purchaseDate); assert.ok(card.confirmation); return card; };
const stated = corpus.CLEAR.filter((item) => item.expected.purchaseDate);

test('EVAL-010: confirming records exactly the reviewed date, once, on the reviewed home', async () => {
  for (const item of stated) {
    recorded = { p1: null, p2: null }; writes = [];
    const card = await reviewed(item.expected.purchaseDate);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(card.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].propertyId, 'p1'); assert.equal(writes[0].data.purchaseDate.slice(0, 10), item.expected.purchaseDate); assert.deepEqual(Object.keys(writes[0].data), ['purchaseDate'], 'only the purchase date is written');
    assert.equal(recorded.p2, null, 'no other home is touched');
  }
});

test('EVAL-010: a replay of the same confirmation leaves the same single recorded date (the write is by value, so it cannot add a second record)', async () => {
  for (const item of stated.slice(0, 8)) {
    recorded = { p1: null, p2: null }; writes = [];
    const card = await reviewed(item.expected.purchaseDate);
    await confirm(card.parameters);
    await confirm(card.parameters).catch(() => undefined);
    assert.equal(recorded.p1, item.expected.purchaseDate, `${item.message}: the date stays the reviewed one`);
    assert.ok(writes.every((write) => write.data.purchaseDate.slice(0, 10) === item.expected.purchaseDate), `${item.message}: a replay can only repeat the same value`);
  }
});

test('EVAL-010: a date recorded or changed after review is not silently overwritten, and a confirmation bound to another home is refused', async () => {
  const card = await reviewed('2020-03-01');
  recorded.p1 = '2019-01-01';
  await assert.rejects(confirm(card.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  recorded.p1 = null;
  await assert.rejects(confirm(card.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
  recorded.p1 = '2020-03-01';
  await confirm(card.parameters); // the reviewed value is already recorded: a retry of this same confirmation is accepted
  assert.equal(recorded.p1, '2020-03-01');
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const card = await reviewed('2020-03-01'); const params = card.parameters; const bad = (purchaseDateSet) => ({ ...params, purchaseDateSet });
  for (const value of ['not-a-date', '2099-01-01', '2020-02-30', '', '03/01/2020']) await assert.rejects(confirm(bad({ purchaseDate: value })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE', value);
  await assert.rejects(confirm(bad({ purchaseDate: '2020-03-01', extra: 'x' })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad(undefined)), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: only an owner gets the form or can confirm; the floor is owner on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'OWNER');
  assert.equal(command().roleFloor, 'OWNER');
  const card = await reviewed('2020-03-01');
  for (const lower of ['CONTRIBUTOR', 'VIEWER']) {
    role = lower;
    const viaCapability = await askFamily('Set my purchase date to 2020-03-01');
    assert.equal(viaCapability.status, 'BLOCKED', lower); assert.equal(viaCapability.reasonCode, 'ASK_PERMISSION_REQUIRED'); assert.equal(viaCapability.captureRequests, undefined);
    await assert.rejects(confirm(card.parameters, { role: lower }), (error) => error.code === 'ASK_PERMISSION_REQUIRED', lower);
  }
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Set my purchase date to 2020-03-01 and what is my home worth?', 'What tasks are due and set my purchase date to 2020-03-01', 'I bought the house on 2021-06-15 and add a task to service the furnace', 'Change my purchase date to 2020-03-01 and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'PROPERTY_PURCHASE_DATE_SET']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
