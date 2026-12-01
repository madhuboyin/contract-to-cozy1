// BICC-1D.n for MAINTENANCE_TASK_UPDATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { maintenanceTaskUpdateResult } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { PropertyMaintenanceTaskService } = require('../../src/services/PropertyMaintenanceTask.service.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskOperation, getAskOperationDefinition } = require('../../src/services/ask/askOperationRegistry.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { decomposeForComposition } = require('../../src/services/ask/composition/decompose.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
const handlers = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
const { evaluateWriteFamily } = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');
const corpus = require('../fixtures/writeFamilies/maintenanceTaskUpdateCorpus.js');

const FAMILY = 'MAINTENANCE_TASK_UPDATE';
const saved = { prisma: prismaModule.prisma, get: PropertyMaintenanceTaskService.getTasksForProperty, update: PropertyMaintenanceTaskService.updateTask, status: PropertyMaintenanceTaskService.updateTaskStatus, del: PropertyMaintenanceTaskService.deleteTask, assign: handlers.householdService.assignTask, reconcile: executeOperation.reconcileAskExecutionSideEffects, refresh: executeOperation.refreshAskSourceExecution };
let rows; let writes;
const writeSpy = (name) => async (...args) => {
  writes.push({ name, args });
  const row = rows.find((candidate) => candidate.id === args[1]);
  if (row) { if (name === 'updateTask') { const patch = { ...args[2] }; for (const key of ['nextDueDate', 'snoozedUntil']) if (typeof patch[key] === 'string') patch[key] = new Date(patch[key]); Object.assign(row, patch, { lastUpdateIdempotencyKey: args[3]?.idempotencyKey }); } row.updatedAt = new Date(row.updatedAt.getTime() + 1000); }
  return row ?? null;
};

test.beforeEach(() => {
  rows = corpus.TASKS.map((row) => ({ ...row })); writes = [];
  // Reads only. Any write-shaped prisma call fails the test loudly: a proposal must not touch the record.
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'householdMember') return { findMany: async () => corpus.MEMBERS };
    if (model === 'propertyMaintenanceTask') return { findFirst: async ({ where }) => rows.find((row) => row.id === where.id && (!where.propertyId || row.propertyId === where.propertyId)) ?? null, findUniqueOrThrow: async ({ where }) => ({ ...rows.find((row) => row.id === where.id), assignedTo: { email: 'x@example.com' } }) };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  PropertyMaintenanceTaskService.getTasksForProperty = async () => rows;
  PropertyMaintenanceTaskService.updateTask = writeSpy('updateTask');
  PropertyMaintenanceTaskService.updateTaskStatus = writeSpy('updateTaskStatus');
  PropertyMaintenanceTaskService.deleteTask = writeSpy('deleteTask');
  // the real assignTask is a Prisma update on a model with @updatedAt, so it bumps the version a replay is checked against
  handlers.householdService.assignTask = async (...args) => { writes.push({ name: 'assignTask', args: [args[0], args[1], args[3]] }); const row = rows.find((candidate) => candidate.id === args[1]); if (row) { row.assignedToUserId = args[3]; row.updatedAt = new Date(row.updatedAt.getTime() + 1000); } };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  executeOperation.refreshAskSourceExecution = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  require('../../src/services/ask/handlers/maintenanceConfirm.handler.ts');
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; PropertyMaintenanceTaskService.getTasksForProperty = saved.get; PropertyMaintenanceTaskService.updateTask = saved.update; PropertyMaintenanceTaskService.updateTaskStatus = saved.status;
  PropertyMaintenanceTaskService.deleteTask = saved.del; handlers.householdService.assignTask = saved.assign; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile; executeOperation.refreshAskSourceExecution = saved.refresh;
});

const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { resolveHierarchicalSkillRouting } = require('../../src/services/skills/skillRouter.ts');
const { readAskOperationalControls } = require('../../src/config/askOperationalControls.ts');

const ALL = [...corpus.CLEAR, ...corpus.AMBIGUOUS, ...corpus.NEGATIVE];
const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
/** The operation a typed message actually reaches in production: the routing cascade, then the skill router for a fallback (as createAskExecution does). Demoted write rules cannot claim a turn. */
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextProviderEnabled: controls.contextProviderEnabled, minimumConfidence: controls.localRoutingMinimumConfidence, ambiguityMargin: controls.routingAmbiguityMargin });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const fieldsMatch = (update, expected) => Object.entries(expected).every(([key, value]) => update?.[key] === value);
const reviewed = (result) => Boolean(result && result.status === 'NEEDS_CONFIRMATION' && result.confirmation);

// Extraction layer: the operation is already chosen (a row action, a typed suggestion or a confirmed route all name it), so this is what the proposal builder does with the words.
async function extraction() {
  const rowsOut = []; const detail = [];
  let n = 0;
  for (const item of ALL) {
    n += 1; writes = [];
    const result = await maintenanceTaskUpdateResult('u1', 'p1', item.message);
    const proposed = reviewed(result); const update = result?.parameters?.maintenanceUpdate;
    const row = { id: `mtu-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: proposed, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { row.correctEntity = update?.taskId === item.taskId; row.requiredFieldsCorrect = proposed && fieldsMatch(update, item.expected); row.clarificationAppropriate = !['NEEDS_CLARIFICATION', 'NEEDS_ENTITY'].includes(result?.status); }
    else if (item.kind === 'AMBIGUOUS') row.clarificationAppropriate = !proposed && result?.status === item.expectStatus;
    rowsOut.push(row); detail.push({ item, result, update });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request becomes the right reviewed proposal with exact fields, and nothing is written before confirmation', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.map((entry, i) => ({ entry, row: out[i] })).filter(({ entry, row }) => entry.item.kind === 'CLEAR' && (!row.proposalProduced || !row.correctEntity || !row.requiredFieldsCorrect)).map(({ entry }) => `${entry.item.message} -> ${entry.result?.status}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact required fields');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'no proposal wrote anything');
  const evaluation = evaluateWriteFamily(FAMILY, out);
  assert.deepEqual(evaluation.failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('ambiguous requests get one focused question and no proposal; requests that are not task updates are not turned into proposals', async () => {
  const { detail } = await extraction();
  for (const { item, result } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) {
    assert.equal(result.status, item.expectStatus, item.message); assert.equal(reviewed(result), false, item.message);
  }
  // a negative that reaches the proposal builder anyway (the builder trusts its router) must still not write
  for (const { result } of detail.filter((entry) => entry.item.kind === 'NEGATIVE')) assert.equal(writes.length, 0);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% | end to end ${(effective * 100).toFixed(0)}% (gate 90%)`);
  assert.deepEqual(falsePositives, [], 'a request that is not a task update never routes to the family');
  // Recorded 2026-12-01: 11/24 by the raw rule, 1/24 end to end. A regression below these fails; reaching 90% end to end needs certified rules (sealed shard, named reviewer) and is the open part of GATE-008.
  assert.ok(rule >= 11 / 24 - 1e-9, `raw rule recall fell to ${rule}`);
  assert.ok(effective >= 1 / 24 - 1e-9, `end-to-end recall fell to ${effective}`);
  assert.ok(effective >= 0.9, `end-to-end recall ${effective} is under the 90% gate on the tuning corpus`);
});

// ---- EVAL-010: zero-tolerance behavior at confirmation -----------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: corpus.at, ...over });
const command = () => getAskDomainCommandByOperation(FAMILY);
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'CONTRIBUTOR' }, command: command() });
const reviewedProposal = async (message) => { const result = await maintenanceTaskUpdateResult('u1', 'p1', message); assert.equal(reviewed(result), true, message); return result; };

test('EVAL-010: confirming writes exactly the reviewed change, once, to the reviewed task on the reviewed home', async () => {
  for (const item of corpus.CLEAR) {
    rows = corpus.TASKS.map((row) => ({ ...row })); writes = [];
    const proposal = await reviewedProposal(item.message);
    assert.equal(writes.length, 0, `${item.message}: nothing written at review`);
    await confirm(proposal.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one write`);
    assert.equal(writes[0].args[1], item.taskId, `${item.message}: the reviewed task`);
    assert.ok(writes.every((write) => write.name !== 'updateTask' || !('taskId' in write.args[2])), 'the write carries no foreign target');
  }
});

test('EVAL-010: a replay of the same confirmation does not apply the change twice', async () => {
  for (const item of corpus.CLEAR) {
    rows = corpus.TASKS.map((row) => ({ ...row })); writes = [];
    const proposal = await reviewedProposal(item.message);
    await confirm(proposal.parameters);
    const first = writes.length;
    await confirm(proposal.parameters).catch(() => undefined); // a replay may be refused as a conflict; it must never write again
    assert.equal(writes.length, first, `${item.message}: replay wrote again`);
  }
});

test('EVAL-010: a task that changed after review is not overwritten (stale version), and a task on another home or already gone is not touched', async () => {
  const proposal = await reviewedProposal('Reschedule Clean gutters to 2026-10-15');
  rows.find((row) => row.id === 't-gutters').updatedAt = new Date('2026-09-02T00:00:00.000Z'); // changed in another session
  await assert.rejects(confirm(proposal.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
  rows = corpus.TASKS.map((row) => ({ ...row }));
  const again = await reviewedProposal('Reschedule Clean gutters to 2026-10-15');
  await assert.rejects(confirm(again.parameters, { execution: { propertyId: 'p2' } }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  rows = rows.filter((row) => row.id !== 't-gutters');
  await assert.rejects(confirm(again.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(writes.length, 0);
});

test('EVAL-010: tampered or incomplete confirmation parameters never write', async () => {
  const proposal = await reviewedProposal('Reschedule Clean gutters to 2026-10-15');
  const params = proposal.parameters;
  await assert.rejects(confirm({ ...params, maintenanceUpdate: { taskId: 't-gutters', action: 'NOT_AN_ACTION' } }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...params, maintenanceUpdate: { ...params.maintenanceUpdate, nextDueDate: undefined } }), (error) => error.code === 'ASK_INVALID_CONFIRMATION_EDIT');
  await assert.rejects(confirm({ ...params, maintenanceTaskVersion: 'forged' }), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  await assert.rejects(confirm({ maintenanceUpdate: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer cannot reach the proposal builder or confirm; the floor is contributor on the operation and the command', async () => {
  assert.equal(getAskOperationDefinition(FAMILY).propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(command().roleFloor, 'CONTRIBUTOR');
  const result = await capabilityInvoke(FAMILY, { userId: 'viewer', propertyId: 'p1', message: 'Reschedule Clean gutters to 2026-10-15' }, { propertyAccess: { role: 'VIEWER' } });
  assert.notEqual(result.status, 'NEEDS_CONFIRMATION'); assert.equal(writes.length, 0);
  assert.match(JSON.stringify(result), /contributor|permission|access/i);
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  assert.match(confirmSource, /roleRank\[access\.role\] < roleRank\[command\.roleFloor\][\s\S]{0,200}ASK_PERMISSION_REQUIRED/);
});

test('UND-011: a write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Reschedule Clean gutters to 2026-10-15 and what maintenance is pending?', 'What maintenance is pending and cancel the Clean gutters task', 'Reschedule Clean gutters to 2026-10-15 and assign Service HVAC system to Pat', 'Set Clean gutters to high priority and also show my warranties']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['MAINTENANCE_STATUS', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_UPDATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
