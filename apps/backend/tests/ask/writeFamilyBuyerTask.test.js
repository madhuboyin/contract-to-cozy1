// BICC-1D.n for BUYER_TASK_CREATE / BUYER_TASK_COMPLETE / BUYER_TASK_UPDATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the families and finds defects, it does not certify them.
// Each family inherits nothing from another; a typed request proposes a review card for one closing-plan task, and the plan changes only after that card is confirmed.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { HomeBuyerTaskService } = require('../../src/services/HomeBuyerTask.service.ts');
const { buyerTaskVersion } = require('../../src/services/ask/handlers/buyerPlan.handler.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { decomposeForComposition } = require('../../src/services/ask/composition/decompose.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
const { evaluateWriteFamily } = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { resolveHierarchicalSkillRouting } = require('../../src/services/skills/skillRouter.ts');
const { readAskOperationalControls } = require('../../src/config/askOperationalControls.ts');
const corpus = require('../fixtures/writeFamilies/buyerTaskCorpus.js');

const saved = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, getTasks: HomeBuyerTaskService.getTasks, createTask: HomeBuyerTaskService.createTask, updateTask: HomeBuyerTaskService.updateTask,
  presentation: HomeBuyerTaskService.getClosingHomePresentation, reconcile: executeOperation.reconcileAskExecutionSideEffects };
let store; let writes; let role; let active;

test.beforeEach(() => {
  store = corpus.TASKS.map((task) => ({ ...task })); writes = []; role = 'OWNER'; active = true;
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  // The context provider is frozen: stub the canonical presentation it reads. Entity counts need blockers and milestones arrays.
  HomeBuyerTaskService.getClosingHomePresentation = async () => (active ? { presentationMode: 'ACTIVE', overview: { nextAction: null, blockers: [], milestones: [] } } : { presentationMode: 'CANDIDATE', overview: null });
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'property') return { findUnique: async () => ({ timezone: 'America/New_York' }), findFirst: async () => ({ timezone: 'America/New_York' }) };
    if (model === 'householdMember') return { findMany: async () => corpus.MEMBERS };
    if (model === 'homeBuyerTask') return { findFirst: async ({ where }) => store.find((entry) => (where.id ? entry.id === where.id : entry.actionKey === where.actionKey)) ?? null };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  HomeBuyerTaskService.getTasks = async () => store;
  HomeBuyerTaskService.createTask = async (_userId, propertyId, data) => { writes.push({ name: 'create', propertyId, data }); const created = { id: `new-${store.length}`, applicability: 'APPLICABLE', status: 'PENDING', userEditedAt: null, ...data, dueAt: data.dueAt ? new Date(data.dueAt) : null }; store.push(created); return created; };
  HomeBuyerTaskService.updateTask = async (_userId, propertyId, taskId, data) => { writes.push({ name: 'update', propertyId, taskId, data }); const entry = store.find((row) => row.id === taskId); Object.assign(entry, data.status ? { status: data.status } : {}, data.dueAt ? { dueAt: new Date(data.dueAt) } : {}, 'assignedToUserId' in data ? { assignedToUserId: data.assignedToUserId } : {}, { userEditedAt: new Date() }); return entry; };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
});
test.afterEach(() => {
  prismaModule.prisma = saved.prisma; propertyAccess.resolvePropertyAccess = saved.access; HomeBuyerTaskService.getTasks = saved.getTasks; HomeBuyerTaskService.createTask = saved.createTask; HomeBuyerTaskService.updateTask = saved.updateTask;
  HomeBuyerTaskService.getClosingHomePresentation = saved.presentation; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
});

const FAMILIES = {
  BUYER_TASK_CREATE: { clear: corpus.CREATE_CLEAR, ambiguous: corpus.CREATE_AMBIGUOUS, read: (p) => ({ title: p.buyerTaskTitle, dueAt: p.buyerTaskDueAt }), same: (got, want) => got.title === want.title && got.dueAt === want.dueAt },
  BUYER_TASK_COMPLETE: { clear: corpus.COMPLETE_CLEAR, ambiguous: corpus.COMPLETE_AMBIGUOUS, read: (p) => ({ taskId: p.buyerTaskId }), same: (got, want) => got.taskId === want.taskId },
  BUYER_TASK_UPDATE: { clear: corpus.UPDATE_CLEAR, ambiguous: corpus.UPDATE_AMBIGUOUS, read: (p) => ({ taskId: p.buyerTaskId, action: p.buyerTaskAction, dueAt: p.buyerTaskDueAt, assignee: p.buyerTaskAssigneeUserId }),
    same: (got, want) => got.taskId === want.taskId && got.action === want.action && (want.dueAt === undefined || got.dueAt === want.dueAt) && (want.assignee === undefined || got.assignee === want.assignee) },
};

const ruleRoutes = (family, message) => resolveAskOperation(message).operationId === family;
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextPresent: true });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const ask = (family, message) => capabilityInvoke(family, { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role } });

for (const [family, spec] of Object.entries(FAMILIES)) {
  test(`${family} extraction (GATE-008 tuning): given the operation, every clear request opens the review card for the right task and values, and nothing is written`, async () => {
    const rowsOut = []; const misses = []; let n = 0;
    for (const item of [...spec.clear, ...spec.ambiguous]) {
      n += 1; writes = []; store = corpus.TASKS.map((task) => ({ ...task }));
      const result = await ask(family, item.message); const proposal = result.status === 'NEEDS_CONFIRMATION';
      const got = proposal ? spec.read(result.parameters) : null;
      const row = { id: `${family}-${n}`, family, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: proposal, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
        unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
      if (item.kind === 'CLEAR') { const ok = Boolean(got) && spec.same(got, item.expected); row.correctEntity = ok; row.requiredFieldsCorrect = ok; row.clarificationAppropriate = proposal; if (!ok) misses.push(`${item.message} -> ${result.status} ${JSON.stringify(got)}`); }
      else { row.clarificationAppropriate = !proposal; if (proposal) misses.push(`AMBIGUOUS ${item.message} produced a card ${JSON.stringify(got)}`); }
      rowsOut.push(row);
    }
    assert.deepEqual(misses, []);
    const clear = rowsOut.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
    assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
    assert.ok(proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length / proposals.length >= 0.95, 'exact task and values');
    assert.ok(rowsOut.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
    assert.deepEqual(evaluateWriteFamily(family, rowsOut).failures.filter((failure) => /zero-tolerance/.test(failure)), []);
  });

  test(`${family} routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, with no non-family request claimed`, () => {
    const clear = spec.clear;
    const rule = clear.filter((item) => ruleRoutes(family, item.message)).length / clear.length;
    const effective = clear.filter((item) => effectiveOperation(item.message) === family).length / clear.length;
    const others = Object.keys(FAMILIES);
    const falsePositives = corpus.NEGATIVE.filter((item) => others.includes(effectiveOperation(item.message)) || others.some((f) => ruleRoutes(f, item.message))).map((item) => item.message);
    const missed = clear.filter((item) => effectiveOperation(item.message) !== family).map((item) => item.message);
    console.log(`${family} routing recall: raw rule ${(rule * 100).toFixed(0)}% | end to end ${(effective * 100).toFixed(0)}% (gate 90%); missed: ${JSON.stringify(missed)}`);
    assert.deepEqual(falsePositives, []);
    assert.ok(rule >= 0.9 - 1e-9, `raw rule recall fell to ${rule}`); assert.ok(effective >= 0.9 - 1e-9, `end-to-end recall fell to ${effective}`);
  });
}

// ---- EVAL-010 -------------------------------------------------------------------------------------------------------------------------------------------------------------
const execution = (family, over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: family, createdAt: corpus.at, ...over });
const confirm = (family, parameters, over = {}) => confirmCapabilityInvoke(family, { userId: 'u1', execution: execution(family, over.execution), parameters, access: { role: over.role ?? 'OWNER' }, command: getAskDomainCommandByOperation(family) });
const reviewed = async (family, message) => { const card = await ask(family, message); assert.equal(card.status, 'NEEDS_CONFIRMATION', message); return card; };

test('EVAL-010: confirming a create adds exactly the reviewed task once; a replay of the same confirmation adds no second one', async () => {
  for (const item of corpus.CREATE_CLEAR) {
    store = corpus.TASKS.map((task) => ({ ...task })); writes = [];
    const card = await reviewed('BUYER_TASK_CREATE', item.message);
    assert.equal(writes.length, 0);
    await confirm('BUYER_TASK_CREATE', card.parameters);
    await confirm('BUYER_TASK_CREATE', card.parameters);
    assert.equal(writes.length, 1, `${item.message}: exactly one task`);
    assert.equal(writes[0].data.title, item.expected.title); assert.equal(writes[0].propertyId, 'p1'); assert.equal(store.length, corpus.TASKS.length + 1);
  }
});

test('EVAL-010: confirming a completion completes exactly the reviewed task once, with attestation; a replay writes nothing more', async () => {
  for (const item of corpus.COMPLETE_CLEAR) {
    store = corpus.TASKS.map((task) => ({ ...task })); writes = [];
    const card = await reviewed('BUYER_TASK_COMPLETE', item.message);
    assert.equal(writes.length, 0);
    await confirm('BUYER_TASK_COMPLETE', card.parameters);
    await confirm('BUYER_TASK_COMPLETE', card.parameters).catch(() => undefined);
    assert.deepEqual(writes.map((write) => [write.taskId, write.data.status]), [[item.expected.taskId, 'COMPLETED']], item.message);
    assert.equal(writes[0].data.completionEvidenceJson.proofType, 'USER_ATTESTATION');
  }
});

test('EVAL-010: confirming an update changes only what was reviewed on the reviewed task', async () => {
  for (const item of corpus.UPDATE_CLEAR) {
    store = corpus.TASKS.map((task) => ({ ...task })); writes = [];
    const card = await reviewed('BUYER_TASK_UPDATE', item.message);
    assert.equal(writes.length, 0);
    await confirm('BUYER_TASK_UPDATE', card.parameters);
    assert.equal(writes.length, 1, item.message); assert.equal(writes[0].taskId, item.expected.taskId);
    const keys = Object.keys(writes[0].data).sort();
    assert.deepEqual(keys, item.expected.action === 'RESCHEDULE' ? ['dueAt'] : ['assignedToUserId'], item.message);
  }
});

test('EVAL-010: a task that changed after review is never silently overwritten, and a task from another home or a tampered id never writes', async () => {
  for (const [family, message] of [['BUYER_TASK_COMPLETE', 'Mark the appraisal task as done'], ['BUYER_TASK_UPDATE', 'Reschedule the appraisal task to 2026-12-20']]) {
    store = corpus.TASKS.map((task) => ({ ...task })); writes = [];
    const card = await reviewed(family, message);
    store[0].status = 'IN_PROGRESS'; store[0].userEditedAt = new Date('2026-09-02T00:00:00.000Z');
    await assert.rejects(confirm(family, card.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT', family);
    await assert.rejects(confirm(family, { ...card.parameters, buyerTaskId: 'nope' }), (error) => ['ASK_CONFIRMATION_NOT_ACTIVE', 'ASK_CONTEXT_VERSION_CONFLICT'].includes(error.code), family);
    await assert.rejects(confirm(family, { ...card.parameters, buyerTaskId: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE', family);
    assert.equal(writes.length, 0, family);
  }
  await assert.rejects(confirm('BUYER_TASK_CREATE', { buyerTaskTitle: '   ' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: with no active Buyer Plan no card opens for any family; a viewer gets no card and cannot confirm; the command floor is contributor', async () => {
  for (const family of Object.keys(FAMILIES)) assert.equal(getAskDomainCommandByOperation(family).roleFloor, 'CONTRIBUTOR', family);
  const cards = { BUYER_TASK_CREATE: await reviewed('BUYER_TASK_CREATE', 'Add a closing task to book the movers'), BUYER_TASK_COMPLETE: await reviewed('BUYER_TASK_COMPLETE', 'Mark the appraisal task as done'), BUYER_TASK_UPDATE: await reviewed('BUYER_TASK_UPDATE', 'Reschedule the appraisal task to 2026-12-20') };
  active = false;
  assert.equal((await ask('BUYER_TASK_CREATE', 'Add a closing task to book the movers')).reasonCode, 'BUYER_PLAN_NOT_ACTIVE');
  active = true; role = 'VIEWER';
  for (const [family, message] of [['BUYER_TASK_CREATE', 'Add a closing task to book the movers'], ['BUYER_TASK_COMPLETE', 'Mark the appraisal task as done'], ['BUYER_TASK_UPDATE', 'Reschedule the appraisal task to 2026-12-20']]) {
    const blocked = await ask(family, message);
    assert.equal(blocked.status, 'BLOCKED', family); assert.equal(blocked.reasonCode, 'ASK_PERMISSION_REQUIRED'); assert.equal(blocked.confirmation, undefined);
    await assert.rejects(confirm(family, cards[family].parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED', family);
  }
  assert.equal(writes.length, 0);
});

test('UND-011: a closing-task write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Add a closing task to book the movers and what is my home worth?', 'Mark the appraisal task as done and show my warranties', 'Reschedule the appraisal task to 2026-12-20 and add a task to service the furnace', 'Assign the survey task to Sarah and mark the title task done']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', ...Object.keys(FAMILIES)]), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
