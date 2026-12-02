// BICC-1D.n for WARRANTY_UPDATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from another family; this file measures warranty editing on its own. A typed edit opens the Edit warranty form for the named warranty (the proposal), with the stated value filled in;
// the review card follows only after the form is submitted, and the warranty changes only after that card is confirmed.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const writesHandler = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
const homeManagement = require('../../src/services/home-management.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { warrantyEditorValues } = require('../../src/services/ask/support/warrantyEditor.ts');
const { warrantyContextVersion } = require('../../src/services/ask/suggestedActions/domainVersions.ts');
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
const { warrantyUpdateRequestFromMessage, isoDayFromText } = require('../../src/services/ask/support/warrantyUpdateSeed.ts');
const corpus = require('../fixtures/writeFamilies/warrantyUpdateCorpus.js');

const FAMILY = 'WARRANTY_UPDATE';
const saved = { prisma: prismaModule.prisma, updateWarranty: homeManagement.updateWarranty, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects };
let rows; let writes; let role;
const fresh = () => corpus.WARRANTIES.map((row) => ({ ...row, homeownerProfile: { ...row.homeownerProfile } }));

test.beforeEach(() => {
  rows = fresh(); writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'warranty') return {
      findMany: async ({ where }) => rows.filter((row) => row.propertyId === where.propertyId),
      count: async ({ where }) => rows.filter((row) => row.propertyId === where.propertyId && (!where.homeownerProfile || row.homeownerProfile.userId === where.homeownerProfile.userId)).length,
      findFirst: async ({ where }) => rows.find((row) => row.id === where.id && row.propertyId === where.propertyId) ?? null,
      findUniqueOrThrow: async ({ where }) => rows.find((row) => row.id === where.id),
    };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  homeManagement.updateWarranty = async (warrantyId, profileId, patch, options) => {
    writes.push({ name: 'updateWarranty', warrantyId, profileId, patch, options });
    const row = rows.find((candidate) => candidate.id === warrantyId); Object.assign(row, patch, { updatedAt: new Date('2026-09-02T00:00:00.000Z') });
    return row;
  };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/recordConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; homeManagement.updateWarranty = saved.updateWarranty; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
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
const changedFields = (result, row) => {
  const original = warrantyEditorValues(row); const answer = result?.captureRequests?.[0]?.currentAnswer ?? {};
  return Object.fromEntries(Object.keys(original).filter((key) => answer[key] !== undefined && answer[key] !== original[key]).map((key) => [key, answer[key]]));
};

// Extraction layer: the operation is already chosen, so this is what the handler does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of [...corpus.CLEAR, ...corpus.AMBIGUOUS]) {
    n += 1; writes = [];
    const result = await askFamily(item.message);
    const opened = result?.status === 'NEEDS_CONTEXT' && Boolean(result.captureRequests?.[0]); const chosen = result?.parameters?.warrantyId;
    const row = { id: `wup-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: opened, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    let diff = {};
    if (item.kind === 'CLEAR') {
      const e = item.expected; diff = opened ? changedFields(result, rows.find((r) => r.id === chosen)) : {};
      row.correctEntity = chosen === e.warrantyId; row.requiredFieldsCorrect = opened && chosen === e.warrantyId && JSON.stringify(Object.entries(diff).sort()) === JSON.stringify(Object.entries(e.values).sort()); row.clarificationAppropriate = opened;
    } else { row.clarificationAppropriate = result?.status === 'NEEDS_ENTITY' && !opened; row.wrongEntityEffect = opened; }
    rowsOut.push(row); detail.push({ item, result, chosen, diff });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens the edit form for the right warranty with exactly the stated value filled in, and nothing is written', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.correctEntity || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status} ${entry.chosen} ${JSON.stringify(entry.diff)}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact warranty and seeded values');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('a request whose warranty cannot be told from the words gets one focused question with the person\'s own warranties, never a guessed warranty or a form', async () => {
  const { detail } = await extraction();
  for (const { item, result } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, 'NEEDS_ENTITY', item.message);
    assert.equal(result.captureRequests, undefined, `${item.message}: no form`);
    assert.equal(result.parameters?.warrantyId, undefined, `${item.message}: no warranty chosen`);
    assert.match(JSON.stringify(result.blocks), /State Farm/, `${item.message}: the person's warranties are offered`);
    assert.doesNotMatch(JSON.stringify(result.blocks), /Cinch/, `${item.message}: another member's warranty is not offered`);
  }
  assert.equal(writes.length, 0);
});

test("another member's warranty is named but never opened: the person is told it cannot be edited here", async () => {
  const result = await askFamily('Edit the Cinch warranty');
  assert.equal(result.status, 'NOT_APPLICABLE'); assert.equal(result.reasonCode, 'WARRANTY_NOT_OWNED_BY_REQUESTER'); assert.equal(result.captureRequests, undefined);
  assert.equal(writes.length, 0);
});

test('the parser reads dates the way people type them, never invents a value, and keeps which warranty apart from the new value', () => {
  assert.equal(isoDayFromText('on 5/1/2027'), '2027-05-01'); assert.equal(isoDayFromText('May 1st, 2027'), '2027-05-01'); assert.equal(isoDayFromText('2027-02-30'), null); assert.equal(isoDayFromText('13/45/2027'), null); assert.equal(isoDayFromText('soon'), null);
  assert.deepEqual(warrantyUpdateRequestFromMessage('Change my warranty provider to Frontdoor'), { subject: 'Change my warranty provider', values: { providerName: 'Frontdoor' } });
  assert.deepEqual(warrantyUpdateRequestFromMessage('Update the cost of the Sears warranty to a lot'), { subject: 'Update the cost of the Sears warranty', values: {} });
  assert.deepEqual(warrantyUpdateRequestFromMessage('Change the expiry date of the Sears warranty to someday').values, {});
  assert.deepEqual(warrantyUpdateRequestFromMessage('Edit the Sears warranty').values, {});
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  const missed = clear.filter((item) => effectiveOperation(item.message) !== FAMILY).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%); missed: ${JSON.stringify(missed)}`);
  assert.deepEqual(falsePositives, [], 'a request that is not a warranty edit never routes to the family end to end');
  assert.deepEqual(falsePositivesByRule, [], 'nor does the raw rule claim it');
  assert.ok(rule >= RULE_RECALL_FLOOR - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= END_TO_END_FLOOR - 1e-9, `end-to-end recall fell to ${effective}`);
});
const RULE_RECALL_FLOOR = 0.9;
const END_TO_END_FLOOR = 0.9;

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: over.userId ?? 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'CONTRIBUTOR' }, command: command() });
// What the person does after the form opens: submit it (the seeded values plus any change made in the form), which builds the review card.
const reviewed = async (message, warrantyId, changes = {}) => {
  const opened = await askFamily(message); assert.equal(opened.status, 'NEEDS_CONTEXT', message);
  const answer = { ...opened.captureRequests[0].currentAnswer, ...changes };
  const card = await writesHandler.warrantyUpdateResult('u1', 'p1', message, undefined, { warrantyId, answer });
  assert.equal(card.status, 'NEEDS_CONFIRMATION', `${message}: ${card.reasonCode}`); assert.ok(card.confirmation);
  return card;
};
const seededCases = corpus.CLEAR.filter((item) => Object.keys(item.expected.values).length > 0);

test('EVAL-010: confirming saves exactly the reviewed change to the reviewed warranty, once, with only the changed fields', async () => {
  for (const item of seededCases) {
    rows = fresh(); writes = [];
    const card = await reviewed(item.message, item.expected.warrantyId);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(card.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].warrantyId, item.expected.warrantyId); assert.equal(writes[0].profileId, 'hp1');
    assert.deepEqual(Object.keys(writes[0].patch).sort(), Object.keys(item.expected.values).sort(), `${item.message}: only the changed fields are written`);
    assert.ok(writes[0].options.expectedUpdatedAt, 'compare-and-swap on the reviewed version');
  }
});

test('EVAL-010: a replay of the same confirmation does not write twice', async () => {
  for (const item of seededCases) {
    rows = fresh(); writes = [];
    const card = await reviewed(item.message, item.expected.warrantyId);
    await confirm(card.parameters);
    const first = writes.length;
    await confirm(card.parameters).catch(() => undefined); // a replay may be answered as already saved or refused; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: a warranty changed or removed after review, another home, and another member\'s warranty are refused with no write', async () => {
  const card = await reviewed('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf');
  rows.find((row) => row.id === 'w-sf').updatedAt = new Date('2026-08-20T00:00:00.000Z');
  await assert.rejects(confirm(card.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  rows = fresh();
  const removed = await reviewed('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf');
  rows = rows.filter((row) => row.id !== 'w-sf');
  await assert.rejects(confirm(removed.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  rows = fresh();
  const elsewhere = await reviewed('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf');
  await assert.rejects(confirm(elsewhere.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  await assert.rejects(confirm(elsewhere.parameters, { userId: 'u2' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const card = await reviewed('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf');
  const params = card.parameters; const bad = (warrantyUpdate) => ({ ...params, warrantyUpdate });
  await assert.rejects(confirm(bad({ ...params.warrantyUpdate, changes: { expiryDate: 'not-a-date' } })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad({ ...params.warrantyUpdate, changes: { expiryDate: '2024-01-01' } })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad({ ...params.warrantyUpdate, changes: { providerName: '' } })), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm(bad({ ...params.warrantyUpdate, changes: { homeownerProfileId: 'hp2' } })), (error) => ['ASK_CONFIRMATION_NOT_ACTIVE', 'ASK_INVALID_CONFIRMATION_EDIT'].includes(error.code));
  await assert.rejects(confirm(bad({ ...params.warrantyUpdate, extra: 'x' })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad({ warrantyId: '', changes: {} })), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm(bad(undefined)), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot get the form or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  const card = await reviewed('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf');
  role = 'VIEWER';
  const viaCapability = await askFamily('Change the expiry date of the State Farm warranty to 2027-05-01');
  assert.equal(viaCapability.status, 'BLOCKED'); assert.equal(viaCapability.reasonCode, 'ASK_PERMISSION_REQUIRED'); assert.equal(viaCapability.captureRequests, undefined);
  await assert.rejects(confirm(card.parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Edit the Sears warranty and what warranties do I have?', 'What warranties do I have and update the Frontdoor warranty', 'Change the expiry date of the State Farm warranty to 2027-05-01 and add a task to service the furnace', 'Update the Sears warranty and also show my rooms']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'WARRANTY_UPDATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
