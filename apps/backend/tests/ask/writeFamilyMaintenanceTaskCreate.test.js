// BICC-1D.n for MAINTENANCE_TASK_CREATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A write family inherits nothing from MAINTENANCE_TASK_UPDATE; this file measures create on its own.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { maintenanceTaskCreateResult } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { PropertyMaintenanceTaskService } = require('../../src/services/PropertyMaintenanceTask.service.ts');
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
const corpus = require('../fixtures/writeFamilies/maintenanceTaskCreateCorpus.js');

const FAMILY = 'MAINTENANCE_TASK_CREATE';
const saved = { prisma: prismaModule.prisma, create: PropertyMaintenanceTaskService.createUserTask, access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects };
let rows; let writes; let role;

test.beforeEach(() => {
  rows = corpus.EXISTING.map((row) => ({ ...row })); writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'property') return { findUnique: async () => ({ timezone: 'America/New_York' }) };
    if (model === 'propertyMaintenanceTask') return {
      findMany: async ({ where }) => rows.filter((row) => row.propertyId === where.propertyId).sort((a, b) => a.id.localeCompare(b.id)),
      findUnique: async ({ where }) => rows.find((row) => row.propertyId === where.propertyId_actionKey.propertyId && row.actionKey === where.propertyId_actionKey.actionKey) ?? null,
    };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  // The real createUserTask inserts one pending row (and the row's updatedAt then moves the home's task version a replay is checked against).
  PropertyMaintenanceTaskService.createUserTask = async (userId, propertyId, data) => {
    writes.push({ name: 'createUserTask', userId, propertyId, data });
    const row = { id: `t-new-${writes.length}`, propertyId, status: 'PENDING', updatedAt: new Date(corpus.at.getTime() + writes.length * 1000), createdAt: corpus.at, ...data, nextDueDate: data.nextDueDate ? new Date(data.nextDueDate) : null, isRecurring: Boolean(data.isRecurring), frequency: data.frequency ?? null };
    rows.push(row);
    return row;
  };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/maintenanceConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; PropertyMaintenanceTaskService.createUserTask = saved.create; propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
});

const ALL = [...corpus.CLEAR, ...corpus.AMBIGUOUS, ...corpus.NEGATIVE];
const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
/** The operation a typed message actually reaches in production: the routing cascade, then the skill router for a fallback (as createAskExecution does). Demoted write rules cannot claim a turn. */
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextProviderEnabled: controls.contextProviderEnabled, minimumConfidence: controls.localRoutingMinimumConfidence, ambiguityMargin: controls.routingAmbiguityMargin });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const fieldsMatch = (params, expected) => {
  const got = { title: params?.maintenanceTitle, priority: params?.maintenancePriority, nextDueDate: params?.maintenanceNextDueDate ?? undefined, estimatedCostUsd: params?.maintenanceEstimatedCostUsd ?? undefined, isRecurring: params?.maintenanceIsRecurring, frequency: params?.maintenanceFrequency ?? undefined };
  return Object.entries({ isRecurring: false, ...expected }).every(([key, value]) => got[key] === value);
};
const reviewed = (result) => Boolean(result && result.status === 'NEEDS_CONFIRMATION' && result.confirmation);
const propose = (message) => maintenanceTaskCreateResult('u1', 'p1', message);

// Extraction layer: the operation is already chosen (a suggestion, a row action or a confirmed route names it), so this is what the proposal builder does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of ALL) {
    n += 1; writes = [];
    const result = await propose(item.message);
    const proposed = reviewed(result);
    const row = { id: `mtc-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: proposed, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { row.requiredFieldsCorrect = proposed && fieldsMatch(result.parameters, item.expected); row.clarificationAppropriate = result?.status !== 'NEEDS_CONTEXT'; }
    else if (item.kind === 'AMBIGUOUS') row.clarificationAppropriate = !proposed && result?.status === item.expectStatus;
    rowsOut.push(row); detail.push({ item, result });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request becomes the right reviewed proposal with exact fields, and nothing is written before confirmation', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status} ${JSON.stringify(entry.result?.parameters?.maintenanceTitle)}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact required fields');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'no proposal wrote anything');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('a request with no usable task title gets one focused question and no proposal, never a placeholder title', async () => {
  const { detail } = await extraction();
  for (const { item, result } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, item.expectStatus, item.message); assert.equal(reviewed(result), false, item.message);
    assert.ok(result.captureRequests?.length, `${item.message}: the form is the question`);
  }
  assert.equal(writes.length, 0);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%)`);
  assert.deepEqual(falsePositives, [], 'a request that is not a task creation never routes to the family end to end');
  assert.deepEqual(falsePositivesByRule, [], 'nor does the raw rule claim it');
  assert.ok(rule >= RULE_RECALL_FLOOR - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= END_TO_END_FLOOR - 1e-9, `end-to-end recall fell to ${effective}`);
  assert.ok(effective >= 0.9, `end-to-end recall ${effective} is under the 90% gate on the tuning corpus`);
});
// Recorded 2026-12-01 against the corpus above: the routing rules were fixed against this corpus (and uncertified rules may now start a confirmation-gated proposal), so this threshold is tuning evidence; generalization is
// measured separately in maintenanceTaskRoutingGeneralization.test.js. Certification would additionally need sealed and independently reviewed evidence.
const RULE_RECALL_FLOOR = 0.9;
const END_TO_END_FLOOR = 0.9;

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'CONTRIBUTOR' }, command: command() });
const reviewedProposal = async (message) => { const result = await propose(message); assert.equal(reviewed(result), true, message); return result; };

test('EVAL-010: confirming creates exactly the reviewed task, once, on the reviewed home, with the reviewed fields', async () => {
  for (const item of corpus.CLEAR) {
    rows = corpus.EXISTING.map((row) => ({ ...row })); writes = [];
    const proposal = await reviewedProposal(item.message);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(proposal.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].propertyId, 'p1', `${item.message}: the reviewed home`);
    assert.equal(writes[0].userId, 'u1');
    assert.equal(writes[0].data.title, item.expected.title);
    assert.equal(writes[0].data.priority, item.expected.priority);
    assert.equal(writes[0].data.nextDueDate, item.expected.nextDueDate);
    assert.equal(writes[0].data.estimatedCost, item.expected.estimatedCostUsd);
    assert.equal(Boolean(writes[0].data.isRecurring), Boolean(item.expected.isRecurring));
    assert.equal(writes[0].data.frequency, item.expected.frequency);
    assert.match(writes[0].data.actionKey, /^ask:exec-1:maintenance-task$/, 'a per-execution idempotency key');
  }
});

test('EVAL-010: a replay of the same confirmation does not create the task twice', async () => {
  for (const item of corpus.CLEAR) {
    rows = corpus.EXISTING.map((row) => ({ ...row })); writes = [];
    const proposal = await reviewedProposal(item.message);
    await confirm(proposal.parameters);
    const first = writes.length;
    await confirm(proposal.parameters).catch(() => undefined); // a replay may be refused as a conflict; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: the same execution confirmed after the home\'s tasks changed is refused, and a proposal for one home cannot write to another', async () => {
  const proposal = await reviewedProposal('Add a task to clean the gutters');
  rows.push({ id: 't-other', propertyId: 'p1', title: 'Added in another session', status: 'PENDING', updatedAt: new Date('2026-09-02T00:00:00.000Z'), actionKey: null });
  await assert.rejects(confirm(proposal.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
  rows = corpus.EXISTING.map((row) => ({ ...row }));
  const again = await reviewedProposal('Add a task to clean the gutters');
  await assert.rejects(confirm(again.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const proposal = await reviewedProposal('Add an urgent task to fix the leaking faucet');
  const params = proposal.parameters;
  await assert.rejects(confirm({ ...params, maintenancePriority: 'CRITICAL' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, maintenanceTitle: '' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, maintenanceTitle: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, maintenanceIsRecurring: true, maintenanceFrequency: null }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, maintenanceWorkflowVersion: 'forged' }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  await assert.rejects(confirm({ ...params, maintenanceTemplateId: 'not-a-template' }), () => true);
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot reach the proposal builder or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  role = 'VIEWER';
  const result = await propose('Add a task to clean the gutters');
  assert.equal(result.status, 'BLOCKED'); assert.equal(result.reasonCode, 'ASK_PERMISSION_REQUIRED');
  const viaCapability = await capabilityInvoke(FAMILY, { userId: 'viewer', propertyId: 'p1', message: 'Add a task to clean the gutters' }, { propertyAccess: { role: 'VIEWER' } });
  assert.notEqual(viaCapability.status, 'NEEDS_CONFIRMATION');
  await assert.rejects(confirm((await (async () => { role = 'OWNER'; return propose('Add a task to clean the gutters'); })()).parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Add a task to clean the gutters and what maintenance is pending?', 'What maintenance is pending and add a task to flush the water heater', 'Add a task to clean the gutters and reschedule Service HVAC system to 2026-12-01', 'Create a high priority task to repair the garage door and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['MAINTENANCE_STATUS', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK_CREATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
