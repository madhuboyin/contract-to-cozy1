const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// ASK_COZY_INLINE_WORKSPACE_FRD v1.68: DO_NOTHING_SIMULATION (Do-Nothing Simulator), the nineteenth new Ask operation for a
// capability the Appendix D audit found with none. The real getLatestRun and listScenarios run against fake prisma
// models, including the primary-owner check and the coverage-conflict gate.

const prismaModule = require('../../src/lib/prisma.ts');
const { doNothingSimulationFromView } = require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { capabilityCardLaunch } = require('../../src/services/ask/askCapabilityCardLaunch.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { getSkillForOperation } = require('../../src/services/skills/skillRegistry.ts');
const { ASK_OPERATION_CAPABILITY } = require('../../src/services/intelligence/capabilitySkillGuidanceBridge.registry.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');

const PAGE = '/dashboard/properties/p1/tools/do-nothing';
const original = prismaModule.prisma;
let queries;

const scenario = (id, overrides = {}) => ({
  id, propertyId: 'p1', homeownerProfileId: 'hp1', name: `Scenario ${id}`, horizonMonths: 12, inputOverrides: {},
  createdAt: new Date('2026-09-01T12:00:00.000Z'), updatedAt: new Date('2026-09-01T12:00:00.000Z'), ...overrides,
});
const run = (overrides = {}) => ({
  id: 'run1', propertyId: 'p1', homeownerProfileId: 'hp1', scenarioId: 's1', status: 'READY', confidence: 'MEDIUM', horizonMonths: 12,
  summary: 'Deferred upkeep raises risk.', riskScoreDelta: 14, expectedCostDeltaCentsMin: 320000, expectedCostDeltaCentsMax: 780000, incidentLikelihood: 'HIGH',
  // Stored as outputsSnapshot on the run row; the service's mapper turns it into the DTO's outputs.
  outputsSnapshot: {
    topRiskDrivers: [{ code: 'AGING_SYSTEMS', title: 'Aging roof', detail: 'Past typical life', severity: 'HIGH' }],
    topCostDrivers: [{ code: 'WH', title: 'Water heater failure', detail: 'Tank age 14 years', severity: 'MEDIUM' }],
    biggestAvoidableLosses: [{ title: 'Leak damage', detail: 'From a failed tank', estCostCentsMin: 150000, estCostCentsMax: 400000 }],
  },
  nextSteps: [{
    title: 'Plan replacement for Oven Range in the next 6-12 months', detail: 'Before winter', priority: 'HIGH',
    action: { id: 'review-repair-replace', label: 'Review repair vs. replace', message: 'Should I repair or replace Oven Range?', operationId: 'REPLACEMENT_GUIDANCE', interactionType: 'CONVERSATION_CONTINUE', entityType: 'INVENTORY_ITEM', entityId: 'oven-1' },
  }],
  decisionTrace: [{ label: 'Baseline', detail: 'Modeled 12 months of inaction.', impact: 'NEUTRAL' }, { label: 'Skipped maintenance', impact: 'NEGATIVE' }], computedAt: new Date('2026-09-15T12:00:00.000Z'), createdAt: new Date('2026-09-15T12:00:00.000Z'), ...overrides,
});

// The DTO shape the service returns, for the view-only tests.
const dto = () => { const { outputsSnapshot, ...rest } = run(); return { ...rest, outputs: outputsSnapshot }; };

function install({ owner = true, conflict = false, latest = run(), scenarios = [scenario('s1', { name: 'Skip a year', inputOverrides: { skipMaintenance: true, riskTolerance: 'LOW', deductibleStrategy: 'KEEP_HIGH', cashBufferCents: 500000 } })] } = {}) {
  queries = [];
  prismaModule.prisma = {
    property: { findFirst: async (query) => { queries.push(['property', query]); return owner ? { id: 'p1', homeownerProfileId: 'hp1' } : null; } },
    doNothingScenario: { findMany: async (query) => { queries.push(['scenarios', query]); return scenarios; } },
    doNothingSimulationRun: { findFirst: async (query) => { queries.push(['run', query]); return latest; } },
    // assertCoverageConflictFree reads pending policy terms first; the conflict case stands in for its refusal.
    insurancePolicyTerm: { findMany: async () => {
      if (conflict) throw Object.assign(new Error('Resolve conflicting coverage records before using them for this decision.'), { statusCode: 409, code: 'COVERAGE_CONFLICT_REVIEW_REQUIRED' });
      return [];
    } },
    insurancePolicyFact: { findMany: async () => [] },
  };
}

test.beforeEach(() => install());
test.afterEach(() => { prismaModule.prisma = original; });

const invoke = () => capabilityInvoke('DO_NOTHING_SIMULATION', { userId: 'u1', propertyId: 'p1', message: 'Show my do-nothing simulation' }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });

test('the operation runs the page\'s load: primary owner only, this owner\'s scenarios, the latest run with no filter', async () => {
  const result = await invoke();
  assert.equal(result.reasonCode, 'DO_NOTHING_READY');
  assert.deepEqual(queries.find(([name]) => name === 'property')[1].where, { id: 'p1', homeownerProfile: { userId: 'u1' } });
  assert.deepEqual(queries.find(([name]) => name === 'scenarios')[1].where, { propertyId: 'p1', homeownerProfileId: 'hp1' });
  assert.deepEqual(queries.find(([name]) => name === 'run')[1].where, { propertyId: 'p1' });
});

test('a household member who is not the primary owner is told so, not shown an error', async () => {
  install({ owner: false });
  const result = await invoke();
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reasonCode, 'DO_NOTHING_PRIMARY_OWNER_ONLY');
});

test('the latest run is summarized with cost range, risk change, likelihood, confidence and its scenario; drivers and scenarios listed', async () => {
  const result = await invoke();
  const [summary, metrics, board, list] = result.blocks;
  assert.equal(summary.title, 'If upkeep across your home is put off for 12 months');
  assert.equal(summary.body, 'Deferred upkeep raises risk. Run for \u201CSkip a year\u201D.');
  assert.equal(summary.tone, 'CAUTION');
  assert.deepEqual(summary.chips.map((chip) => chip.label), ['Medium confidence', 'High incident likelihood', '12-month horizon', 'Run Sep 15, 2026']);
  assert.deepEqual(metrics.metrics.map((metric) => [metric.label, metric.value]), [
    ['Horizon', '12 months'], ['Extra cost if delayed', '$3,200 to $7,800'], ['Chance of problems', 'Higher'], ['Incident likelihood', 'High'], ['Confidence', 'Medium'],
  ]);
  assert.deepEqual(summary.actions.map((action) => [action.id, action.operationId, action.interactionType, action.href]), [['run-do-nothing', 'DO_NOTHING_SIMULATION_RUN', 'START_WORKFLOW', undefined], ['do-nothing-scenario-create', 'DO_NOTHING_SCENARIO_COMMAND', 'START_WORKFLOW', undefined]]);
  assert.equal(result.blocks.some((block) => block.id === 'do-nothing-status'), false);
  assert.equal(board.type, 'INSIGHT_BOARD');
  assert.deepEqual(board.sections.map((section) => [section.title, section.layout, section.items.map((item) => item.title)]), [
    ['Start with these', 'STEPS', ['Plan replacement for Oven Range in the next 6-12 months']],
    ['What could cost you most', 'BARS', ['Leak damage']],
    ['What makes problems likelier', 'CARDS', ['Aging roof']],
    ['What pushes the cost up', 'CARDS', ['Water heater failure']],
    ['How this was worked out', 'DISCLOSURE', ['Skipped maintenance']],
  ]);
  const loss = board.sections[1].items[0];
  assert.equal(loss.valueLabel, '$1,500 to $4,000');
  assert.deepEqual(loss.range, { min: 1500, max: 4000 });
  assert.deepEqual(board.sections[2].items[0].badge, { label: 'High severity', tone: 'CRITICAL' });
  assert.deepEqual(board.sections[2].items[0].actions, [{
    id: 'review-aging-items', label: 'Review aging items', message: 'Show my appliance failure risks', operationId: 'APPLIANCE_FAILURE_RISK',
    interactionType: 'CONVERSATION_CONTINUE', entityType: 'PROPERTY', entityId: 'p1', style: 'SECONDARY',
  }]);
  assert.deepEqual(board.sections[3].items[0].badge, { label: 'Medium severity', tone: 'CAUTION' });
  assert.deepEqual(board.sections[0].items[0].badge, { label: 'High priority', tone: 'CRITICAL' });
  assert.deepEqual(board.sections[0].items[0].actions, [{
    id: 'review-repair-replace', label: 'Review repair vs. replace', message: 'Should I repair or replace Oven Range?',
    operationId: 'REPLACEMENT_GUIDANCE', interactionType: 'CONVERSATION_CONTINUE', entityType: 'INVENTORY_ITEM', entityId: 'oven-1', style: 'SECONDARY',
  }]);
  assert.equal(board.sections[4].summary, '1 step moved the estimate; 1 more had no effect.');
  assert.deepEqual(board.sections[4].items[0].badge, { label: 'Raises the estimate', tone: 'CAUTION' });
  assert.equal(list.id, 'do-nothing-items');
  assert.deepEqual(list.sections.map((section) => [section.title, section.items.map((item) => item.title)]), [['Saved scenarios', ['Skip a year']]]);
  assert.deepEqual(list.sections[0].items[0].meta, ['Skips maintenance', 'Low risk tolerance', 'Deductible: Keep it high', 'Cash buffer $5,000']);
});

test('a stale, failed or low-data run is disclosed; no run is not an all-clear', () => {
  const view = (overrides) => doNothingSimulationFromView({ run: { ...dto(), ...overrides }, scenarios: [] }, 'p1');
  const stale = view({ status: 'STALE' }).blocks[0];
  assert.match(stale.body, /^Out of date: /, 'said first, before any figure');
  assert.equal(stale.chips[0].label, 'Out of date');
  assert.equal(view({ status: 'ERROR' }).blocks.find((block) => block.id === 'do-nothing-status').title, 'This run did not finish cleanly');
  assert.equal(view({ confidence: 'LOW' }).blocks.find((block) => block.id === 'do-nothing-status').title, 'Low-data run');
  const none = doNothingSimulationFromView({ run: null, scenarios: [scenario('s2')] }, 'p1');
  assert.equal(none.reasonCode, 'DO_NOTHING_NO_RUN');
  assert.equal(none.blocks[0].body, 'See what putting off upkeep across your whole home could cost over 6 to 36 months. 1 scenario is saved. Run one below; nothing runs until you confirm.');
  assert.equal(none.blocks.at(-1).title, 'An estimate, not a prediction');
});

test('conflicting coverage records block the run the same way the page does, with a plain explanation', async () => {
  install({ conflict: true });
  const result = await invoke();
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reasonCode, 'DO_NOTHING_COVERAGE_CONFLICT');
  assert.equal(result.blocks[0].title, 'Resolve conflicting coverage records first');
});

test('every block and the boundary survive the answer-trust validator, and the in-Ask Run it again action the whitelist for an owner but not a viewer', async () => {
  const raw = doNothingSimulationFromView({ run: { ...dto(), status: 'STALE' }, scenarios: [scenario('s1')] }, 'p1');
  const result = { ...raw, parameters: { answerTrustEvidence: { schemaVersion: '1.0', sources: [{ sourceId: 'do-nothing-simulator.latest', operationId: 'DO_NOTHING_SIMULATION', status: 'COMPLETE', scope: 'FULL', freshness: 'CURRENT', observedAt: '2026-09-24T00:00:00.000Z' }] } } };
  const { result: validated } = validateAskAnswerTrust({ question: 'Show my do-nothing simulation', operationId: 'DO_NOTHING_SIMULATION', result, propertyId: 'p1' });
  assert.deepEqual(validated.blocks.map((block) => block.id), result.blocks.map((block) => block.id));
  const run = result.blocks[0].actions[0];
  assert.equal(run.id, 'run-do-nothing');
  assert.equal(isAskActionApplicable({ action: run, operationId: 'DO_NOTHING_SIMULATION', propertyId: 'p1', householdRole: 'OWNER', authoritativeSourceAvailable: true }), true);
  assert.equal(isAskActionApplicable({ action: run, operationId: 'DO_NOTHING_SIMULATION', propertyId: 'p1', householdRole: 'VIEWER', authoritativeSourceAvailable: true }), false);
});

test('the complete and oversized legacy-shaped presentations satisfy the saved block contract', () => {
  const ordinary = doNothingSimulationFromView({ run: dto(), scenarios: [scenario('s1')] }, 'p1', true);
  for (const block of ordinary.blocks) assert.equal(AskPresentationBlockSchema.safeParse(block).success, true, block.id);

  const malformedDriver = { code: 'OLD', title: null, detail: null, severity: null };
  const oversized = doNothingSimulationFromView({
    run: {
      ...dto(),
      outputs: {
        topRiskDrivers: Array.from({ length: 120 }, (_, index) => index === 0 ? malformedDriver : { code: `R${index}`, title: `Risk ${index}`, detail: `Detail ${index}`, severity: 'LOW' }),
        topCostDrivers: [],
        biggestAvoidableLosses: [],
      },
      nextSteps: [],
    },
    scenarios: Array.from({ length: 120 }, (_, index) => scenario(`s${index}`)),
  }, 'p1', true);
  for (const block of oversized.blocks) assert.equal(AskPresentationBlockSchema.safeParse(block).success, true, block.id);
  const list = oversized.blocks.find((block) => block.id === 'do-nothing-items');
  assert.ok(list.sections.every((section) => section.items.length <= 100));
  const board = oversized.blocks.find((block) => block.id === 'do-nothing-board');
  assert.ok(board.sections.every((section) => section.items.length <= 100));
});

test('a read-only presentation keeps recommendations informational', () => {
  const board = doNothingSimulationFromView({ run: dto(), scenarios: [] }, 'p1', false).blocks.find((block) => block.id === 'do-nothing-board');
  assert.equal(board.sections.find((section) => section.id === 'do-nothing-next').items[0].actions, undefined);
});

test('cost-of-waiting questions route here; running or editing a simulation and one item\'s decision are not claimed', () => {
  const route = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true });
  for (const message of ['Show my do-nothing simulation', 'What is the cost of doing nothing on this house?', 'What happens if we keep putting things off?', 'What would the cost of waiting a year be for our house?']) {
    assert.equal(route(message).operation?.operationId, 'DO_NOTHING_SIMULATION', message);
  }
  // Each of these matches the pattern, so only the exclusion keeps the deterministic pattern from claiming them.
  for (const message of ['Run a new do-nothing simulation', 'Rename my do-nothing scenario', 'Delete the do-nothing scenario']) {
    const resolution = route(message);
    assert.equal(resolution.stage === 'DETERMINISTIC' && resolution.operation?.operationId === 'DO_NOTHING_SIMULATION', false, message);
  }
});

test('the operation is fully registered: its own skill, the owner floor, the bridge, and the card launch', () => {
  const skill = getSkillForOperation('DO_NOTHING_SIMULATION');
  assert.equal(skill.id, 'do-nothing-simulator');
  assert.equal(skill.authorizationFloor, 'OWNER');
  assert.equal(ASK_OPERATION_CAPABILITY.DO_NOTHING_SIMULATION, 'do-nothing-simulator');
  const launch = capabilityCardLaunch('do-nothing-simulator').inlineLaunch;
  assert.equal(resolveAskRoutingCascade(launch.message, { localRoutingEnabled: true }).operation.operationId, 'DO_NOTHING_SIMULATION');
});

test('an out-of-date run with every detail still fits what an answer may carry', async () => {
  const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
  install({ latest: run({ status: 'STALE' }) });
  const result = await invoke();
  for (const block of result.blocks) assert.ok(AskPresentationBlockSchema.safeParse(block).success, block.id);
  assert.ok(result.blocks[0].chips.length <= 4);
});
