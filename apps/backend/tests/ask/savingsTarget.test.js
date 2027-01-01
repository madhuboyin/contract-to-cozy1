const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { prisma } = require('../../src/lib/prisma');
const propertyAccess = require('../../src/services/propertyAccess.service');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry');
require('../../src/services/ask/askOrchestrator.service');
const OP = 'OWNERSHIP_COST_COMMAND';
let role = 'OWNER';
propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u', propertyId: 'p' });
const execution = require('../../src/services/ask/execution/executeOperation');
execution.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
const { savingsTargetResult } = require('../../src/services/ask/handlers/savingsTarget.handler');
const { SAVINGS_TARGET_ACTION_IDS: A, parseSavingsTarget, savingsTargetBlock, savingsTargetForAnswer } = require('../../src/services/ask/support/savingsTarget');
const { maintenanceBudgetFromView } = require('../../src/services/ask/handlers/applianceOracleBudget.handler');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy');
const { AskPresentationBlockSchema, AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract');
const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator');
const { budgetForecasterService } = require('../../src/services/budgetForecaster.service');

const allowed = (operationId, action) => isAskActionApplicable({ action, operationId, propertyId: 'p', householdRole: 'OWNER', authoritativeSourceAvailable: true });

let saved = null;
prisma.property.findUnique = async () => ({ upkeepMonthlyTargetCents: saved });
prisma.property.updateMany = async ({ where, data }) => {
  if (where.id !== 'p' || where.upkeepMonthlyTargetCents !== saved) return { count: 0 };
  saved = data.upkeepMonthlyTargetCents; return { count: 1 };
};
const open = (actionId, answer) => (answer === undefined
  ? capabilityInvoke(OP, { userId: 'u', propertyId: 'p', message: 'Manage this ownership cost item.', launchContext: { operationId: OP, surface: 'ASK_WORKSPACE', actionId, sourceExecutionId: 'e0' } }, { propertyAccess: { role } })
  : savingsTargetResult('u', 'p', { actionId }, answer));
const confirm = (result) => confirmCapabilityInvoke(OP, { execution: { id: 'e', propertyId: 'p', createdAt: new Date() }, userId: 'u', parameters: JSON.parse(JSON.stringify(result.parameters)), access: { role }, command: getAskDomainCommandByOperation(OP) });

test('a target is set, changed and removed, each after a review', async () => {
  saved = null;
  const form = await open(A.SET);
  assert.equal(form.status, 'NEEDS_CONTEXT');
  AskCaptureRequestSchema.parse(form.captureRequests[0]);
  assert.deepEqual(form.captureRequests[0].currentAnswer, {});
  const review = await open(A.SET, { monthlyAmount: 300 });
  assert.equal(saved, null, 'a review saves nothing');
  assert.deepEqual(review.confirmation.fields.map((f) => f.value), ['$300', '$3,600']);
  const done = await confirm(review);
  assert.equal(saved, 30000);
  done.result.blocks.forEach((b) => AskPresentationBlockSchema.parse(b));
  const change = await open(A.SET, { monthlyAmount: '250.50' });
  assert.equal(change.confirmation.fields[0].value, '$300 → $250.50');
  await confirm(change);
  assert.equal(saved, 25050);
  assert.equal((await open(A.SET, { monthlyAmount: 250.5 })).reasonCode, 'SAVINGS_TARGET_NO_CHANGE');
  await confirm(await open(A.CLEAR));
  assert.equal(saved, null);
  assert.equal((await open(A.CLEAR)).reasonCode, 'SAVINGS_TARGET_NOT_SET');
});

test('a target changed meanwhile is not overwritten', async () => {
  saved = 10000;
  const review = await open(A.SET, { monthlyAmount: 200 });
  saved = 15000;
  await assert.rejects(confirm(review), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  assert.equal(saved, 15000);
});

test('someone who can only view changes nothing, and a bad amount is refused', async () => {
  saved = 10000;
  const review = await open(A.SET, { monthlyAmount: 200 });
  role = 'VIEWER';
  assert.equal((await open(A.SET)).status, 'BLOCKED');
  await assert.rejects(confirm(review), { code: 'ASK_PERMISSION_REQUIRED' });
  role = 'OWNER';
  assert.equal(saved, 10000);
  for (const monthlyAmount of [0, -5, '', null, 'lots', 2_000_000]) assert.equal(parseSavingsTarget({ monthlyAmount }), null, String(monthlyAmount));
});

test('the target is set beside the average, and the figures add up', () => {
  assert.match(savingsTargetBlock(30000, 275.6).body, /\$3,600 a year, and \$24 a month more than the budget’s \$276/);
  assert.match(savingsTargetBlock(20000, 276).body, /\$76 a month less/);
  assert.match(savingsTargetBlock(27600, 276).body, /about the same/);
  assert.match(savingsTargetBlock(null, 276).title, /Set a monthly savings target/);
});

test('a target that can’t be read is not shown as unset', async (t) => {
  const stub = prisma.property.findUnique;
  t.after(() => { prisma.property.findUnique = stub; });
  prisma.property.findUnique = async () => { throw new Error('down'); };
  assert.equal(await savingsTargetForAnswer('p'), undefined);
});

test('the budget answer keeps every button, and is not held back as off topic', async () => {
  const home = { id: 'abc', inventoryItems: [] };
  const monthlyForecasts = await budgetForecasterService.generateMonthlyForecasts(home, 150, 1.2);
  const totalAnnualCost = monthlyForecasts.reduce((sum, month) => sum + month.total, 0);
  const forecast = { propertyId: 'p', propertyAge: 20, totalAnnualCost, monthlyAverage: totalAnnualCost / 12, confidenceLevel: 70, monthlyForecasts, categoryBreakdowns: budgetForecasterService.generateCategoryBreakdowns(home, totalAnnualCost), recommendations: [] };
  for (const target of [null, 30000]) {
    const result = maintenanceBudgetFromView(forecast, 'p', null, { year: 2027, month: 2, total: 412, count: 3 }, target);
    const actions = result.blocks.flatMap((b) => { AskPresentationBlockSchema.parse(b); return b.actions ?? []; });
    assert.deepEqual(actions.map((a) => a.id), [A.SET, ...(target ? [A.CLEAR] : []), 'budget-expenses-open']);
    for (const action of actions) assert.equal(allowed('MAINTENANCE_BUDGET_FORECAST', action), true, action.id);
    for (const question of ['Show my budget planner', 'How much should we budget for home maintenance this year?', 'What is our yearly maintenance budget?', 'What does the budget planner say we will spend on maintenance?']) {
      const verdict = validateAskSemanticAnswerRelevance({ question, operationId: 'MAINTENANCE_BUDGET_FORECAST', result });
      assert.equal(verdict.outcome, 'PASS', `${question} ${JSON.stringify(verdict)}`);
    }
  }
});
