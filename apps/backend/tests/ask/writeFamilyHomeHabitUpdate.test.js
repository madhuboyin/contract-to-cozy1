// BICC-1D.n for HOME_HABIT_UPDATE (GATE-008, EVAL-010, UND-011). Tuning evidence on a revealed team-authored corpus: it measures the family and finds defects, it does not certify it.
// A typed request names one habit in words and opens the same confirmation the habit's buttons open; the habit changes only after that card is confirmed.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const analytics = require('../../src/services/analytics');
require('../../src/services/ask/askOrchestrator.service.ts');
const { HomeHabitCoachService } = require('../../src/services/homeHabitCoach/homeHabitCoachService.ts');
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
const corpus = require('../fixtures/writeFamilies/homeHabitCorpus.js');

const FAMILY = 'HOME_HABIT_UPDATE';
const proto = HomeHabitCoachService.prototype;
const saved = { track: analytics.analyticsEmitter.track, access: propertyAccess.resolvePropertyAccess, list: proto.listActiveHabits, detail: proto.getHabitDetail, reconcile: executeOperation.reconcileAskExecutionSideEffects,
  methods: Object.fromEntries(['adoptHabit', 'completeHabit', 'snoozeHabit', 'skipHabit', 'dismissHabit'].map((name) => [name, proto[name]])) };
let habits; let writes; let role;
const METHOD_ACTION = { adoptHabit: 'ADOPT', completeHabit: 'COMPLETE', snoozeHabit: 'SNOOZE', skipHabit: 'SKIP', dismissHabit: 'DISMISS' };

test.beforeEach(() => {
  habits = corpus.HABITS.map((habit) => ({ ...habit, habitTemplate: { ...habit.habitTemplate } })); writes = []; role = 'OWNER';
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  analytics.analyticsEmitter.track = () => undefined;
  proto.listActiveHabits = async () => ({ habits });
  proto.getHabitDetail = async (_propertyId, habitId) => { const habit = habits.find((entry) => entry.id === habitId); if (!habit) throw Object.assign(new Error('nf'), { statusCode: 404 }); return { habit }; };
  for (const [name, action] of Object.entries(METHOD_ACTION)) proto[name] = async (propertyId, habitId) => { writes.push({ action, propertyId, habitId }); const habit = habits.find((entry) => entry.id === habitId); habit.status = { COMPLETE: 'COMPLETED', SNOOZE: 'SNOOZED', SKIP: 'SKIPPED', DISMISS: 'DISMISSED', ADOPT: habit.status }[action]; if (action === 'ADOPT') habit.linkedMaintenanceTaskId = 'new-task'; habit.updatedAt = new Date(); return {}; };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
});
test.afterEach(() => {
  analytics.analyticsEmitter.track = saved.track;
  propertyAccess.resolvePropertyAccess = saved.access; proto.listActiveHabits = saved.list; proto.getHabitDetail = saved.detail; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
  for (const [name, fn] of Object.entries(saved.methods)) proto[name] = fn;
});

const ruleRoutes = (message) => resolveAskOperation(message).operationId === FAMILY;
function effectiveOperation(message) {
  const controls = readAskOperationalControls();
  const decision = resolveAskRoutingCascade(message, {});
  const skill = resolveHierarchicalSkillRouting(message, decision, { consumer: 'ASK', consumerEnabled: controls.consumerEnabled, domainEnabled: controls.domainEnabled, skillEnabled: controls.skillEnabled, operationEnabled: controls.operationEnabled, adapterEnabled: controls.adapterEnabled, contextPresent: true });
  return decision.stage === 'REMOTE_FALLBACK' && skill.outcome === 'RESOLVED' && skill.selectedOperationId ? skill.selectedOperationId : decision.operation.operationId;
}
const askFamily = (message, launchContext) => capabilityInvoke(FAMILY, { userId: 'u1', propertyId: 'p1', message, ...(launchContext ? { launchContext } : {}) }, { propertyAccess: { role } });
const proposed = (result) => (result?.status === 'NEEDS_CONFIRMATION' ? { habitId: result.parameters.homeHabitId, action: result.parameters.homeHabitAction } : null);

async function extraction() {
  const rowsOut = []; const detail = []; let n = 0;
  for (const item of [...corpus.CLEAR, ...corpus.AMBIGUOUS]) {
    n += 1; writes = [];
    const result = await askFamily(item.message); const got = proposed(result);
    const row = { id: `hh-${n}`, family: FAMILY, clearSupportedIntent: item.kind === 'CLEAR', proposalProduced: Boolean(got), correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true,
      unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: writes.length > 0 };
    if (item.kind === 'CLEAR') { row.correctEntity = got?.habitId === item.expected.habitId; row.requiredFieldsCorrect = got?.action === item.expected.action; row.clarificationAppropriate = Boolean(got); }
    else row.clarificationAppropriate = !got;
    rowsOut.push(row); detail.push({ item, result, got });
  }
  return { rows: rowsOut, detail };
}

test('extraction (GATE-008 tuning): given the operation, every clear request opens the confirmation for the right habit and action, and nothing is written', async () => {
  const { rows: out, detail } = await extraction();
  const clear = out.filter((row) => row.clearSupportedIntent); const proposals = clear.filter((row) => row.proposalProduced);
  const exact = proposals.filter((row) => row.correctEntity && row.requiredFieldsCorrect).length;
  const misses = detail.filter((entry) => entry.item.kind === 'CLEAR' && (entry.got?.habitId !== entry.item.expected.habitId || entry.got?.action !== entry.item.expected.action)).map((entry) => `${entry.item.message} -> ${JSON.stringify(entry.got)} ${entry.result?.reasonCode}`);
  assert.deepEqual(misses, []);
  assert.ok(proposals.length / clear.length >= 0.9, 'proposal recall given the operation');
  assert.ok(exact / proposals.length >= 0.95, 'exact habit and action');
  assert.ok(out.every((row) => !row.preConfirmationMaterialEffect), 'nothing was written');
  assert.deepEqual(evaluateWriteFamily(FAMILY, out).failures.filter((failure) => /zero-tolerance/.test(failure)), []);
});

test('an unnamed, unmatched or ambiguous habit opens no confirmation: a boundary lists the person\'s own habits; a refresh or a non-habit message never opens one', async () => {
  const { detail } = await extraction();
  const expected = { 'Mark this habit done': 'HOME_HABIT_NOT_FOUND', 'Snooze the cleaning habit': 'HOME_HABIT_AMBIGUOUS', 'Skip the basement humidity habit': 'HOME_HABIT_NOT_FOUND', 'Stop suggesting the habit': 'HOME_HABIT_NOT_FOUND' };
  for (const { item, result, got } of detail.filter((entry) => entry.item.kind === 'AMBIGUOUS')) { assert.equal(got, null, item.message); assert.equal(result.reasonCode, expected[item.message], item.message); assert.match(result.blocks[0].body, /Your habits: /); }
  const refreshed = await askFamily('Snooze the gutter cleaning habit', { surface: 'ASK_REFRESH' });
  assert.equal(refreshed.reasonCode, 'ASK_HOME_HABIT_NOT_DIRECTLY_ROUTABLE');
  assert.equal((await askFamily('Show my home habits')).reasonCode, 'ASK_HOME_HABIT_NOT_DIRECTLY_ROUTABLE');
  // A habit already in the maintenance routine is owned by its task: the habit's actions do not apply.
  assert.equal((await askFamily('Skip the sump pump habit')).reasonCode, 'HOME_HABIT_ACTION_NOT_ALLOWED');
  // The review's own action only exists for LOW_CONSEQUENCE, non-ad-hoc habits.
  habits[0].habitTemplate.safetyTier = 'HIGH'; assert.equal((await askFamily('Add the gutter cleaning habit to my routine')).reasonCode, 'HOME_HABIT_ACTION_NOT_ALLOWED');
  assert.equal(writes.length, 0);
});

test('routing layer (GATE-008 tuning threshold): at least 90% of clear requests reach this operation end to end, reported by layer, with no non-family request claimed', () => {
  const clear = corpus.CLEAR;
  const rule = clear.filter((item) => ruleRoutes(item.message)).length / clear.length;
  const effective = clear.filter((item) => effectiveOperation(item.message) === FAMILY).length / clear.length;
  const falsePositives = corpus.NEGATIVE.filter((item) => effectiveOperation(item.message) === FAMILY).map((item) => item.message);
  const falsePositivesByRule = corpus.NEGATIVE.filter((item) => ruleRoutes(item.message)).map((item) => item.message);
  const missed = clear.filter((item) => effectiveOperation(item.message) !== FAMILY).map((item) => item.message);
  console.log(`routing recall: raw rule ${(rule * 100).toFixed(0)}% (${Math.round(rule * clear.length)}/${clear.length}) | end to end ${(effective * 100).toFixed(0)}% (${Math.round(effective * clear.length)}/${clear.length}) (gate 90%); missed: ${JSON.stringify(missed)}`);
  assert.deepEqual(falsePositives, []); assert.deepEqual(falsePositivesByRule, []);
  assert.ok(rule >= 0.9 - 1e-9); assert.ok(effective >= 0.9 - 1e-9);
});

// ---- EVAL-010 -------------------------------------------------------------------------------------------------------------------------------------------------------------
const execution = (over = {}) => ({ id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: FAMILY, createdAt: new Date('2026-09-01T00:00:00.000Z'), ...over });
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(FAMILY, { userId: 'u1', execution: execution(over.execution), parameters, access: { role: over.role ?? 'OWNER' }, command: getAskDomainCommandByOperation(FAMILY) });
const reviewed = async (message) => { const card = await askFamily(message); assert.equal(card.status, 'NEEDS_CONFIRMATION', message); return card; };

test('EVAL-010: confirming applies exactly the reviewed action to exactly the reviewed habit, once', async () => {
  for (const item of corpus.CLEAR) {
    habits = corpus.HABITS.map((habit) => ({ ...habit, habitTemplate: { ...habit.habitTemplate } })); writes = [];
    const card = await reviewed(item.message);
    assert.equal(writes.length, 0, `${item.message}: nothing changed at review`);
    await confirm(card.parameters);
    assert.deepEqual(writes.map((write) => [write.action, write.habitId, write.propertyId]), [[item.expected.action, item.expected.habitId, 'p1']], item.message);
  }
});

test('EVAL-010: a replay of the same confirmation changes nothing more (the habit is already in the reviewed state)', async () => {
  for (const item of corpus.CLEAR.slice(0, 12)) {
    habits = corpus.HABITS.map((habit) => ({ ...habit, habitTemplate: { ...habit.habitTemplate } })); writes = [];
    const card = await reviewed(item.message);
    await confirm(card.parameters);
    await confirm(card.parameters).catch(() => undefined);
    assert.equal(writes.length, 1, `${item.message}: a replay writes nothing more`);
  }
});

test('EVAL-010: a habit that changed after review is not silently overwritten, a missing habit and a tampered request never write', async () => {
  const card = await reviewed('Snooze the smoke detector habit');
  habits.find((habit) => habit.id === 'h-smoke').status = 'SKIPPED'; habits.find((habit) => habit.id === 'h-smoke').updatedAt = new Date('2026-09-02T00:00:00.000Z');
  await assert.rejects(confirm(card.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  await assert.rejects(confirm({ ...card.parameters, homeHabitId: 'nope' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...card.parameters, homeHabitAction: 'DELETE' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(confirm({ ...card.parameters, homeHabitId: undefined }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(writes.length, 0);
});

test('EVAL-010: a viewer gets no confirmation and cannot confirm; the command floor is contributor', async () => {
  assert.equal(getAskDomainCommandByOperation(FAMILY).roleFloor, 'CONTRIBUTOR');
  const card = await reviewed('Skip the dryer vent habit');
  role = 'VIEWER';
  const blocked = await askFamily('Skip the dryer vent habit');
  assert.equal(blocked.status, 'BLOCKED'); assert.equal(blocked.reasonCode, 'ASK_PERMISSION_REQUIRED'); assert.equal(blocked.confirmation, undefined);
  await assert.rejects(confirm(card.parameters, { role: 'VIEWER' }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  assert.equal(writes.length, 0);
});

test('UND-011: a habit write is never composed with a read or another write; it opens its own review', () => {
  for (const message of ['Snooze the gutter cleaning habit and what is my home worth?', 'Mark the smoke detector habit done and show my warranties', 'Skip the dryer vent habit and add a task to service the furnace']) {
    const decision = decomposeForComposition(message, { eligibleOperationIds: new Set(['INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_TASK_CREATE', 'HOME_HABIT_UPDATE']), knownNames: [] });
    assert.notEqual(decision.kind, 'COMPOSE', message);
  }
});
