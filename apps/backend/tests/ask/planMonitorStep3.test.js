const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { prisma } = require('../../src/lib/prisma');
const { nextDate } = require('../../src/services/ask/askDiscoveryIndicators');
const { maintenanceBudgetFromView } = require('../../src/services/ask/handlers/applianceOracleBudget.handler');
const { recordedUpkeepThisYear, UPKEEP_EXPENSE_CATEGORIES } = require('../../src/services/ask/support/budgetRecordedSpending');
const { budgetForecasterService } = require('../../src/services/budgetForecaster.service');
const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator');

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map((month) => ({ month, routine: 60, preventive: 30, unexpected: 10, total: 100, tasks: ['HVAC filter change'] }));
const forecast = { propertyId: 'p', propertyAddress: 'x', propertyAge: 10, totalAnnualCost: 1200, monthlyAverage: 100, confidenceLevel: 70, monthlyForecasts: months, categoryBreakdowns: [{ category: 'HVAC & Plumbing', annualCost: 1200, percentage: 100, items: ['Filters'] }], recommendations: [], generatedAt: new Date() };
const recordedBlock = (recorded) => maintenanceBudgetFromView(forecast, 'p', null, recorded).blocks.find((b) => b.id === 'budget-forecast-recorded');

test('recorded upkeep sits beside the forecast for the same months', () => {
  const block = recordedBlock({ year: 2027, month: 2, total: 412.4, count: 3 });
  assert.deepEqual(block.sections[0].items.map((i) => [i.title, i.status]), [['You recorded', '$412'], ['Forecast, January to March', '$300']]);
  assert.equal(block.actions[0].id, 'budget-expenses-open');
  assert.equal(recordedBlock({ year: 2027, month: 0, total: 0, count: 0 }).sections[0].items[1].title, 'Forecast for January');
  assert.equal(recordedBlock(null), undefined, 'nothing is said when it can’t be read');
});

test('the budget answer, as the planner really fills it, is not held back as off topic', async () => {
  const home = { id: 'abc', inventoryItems: [] };
  const monthlyForecasts = await budgetForecasterService.generateMonthlyForecasts(home, 150, 1.2);
  const totalAnnualCost = monthlyForecasts.reduce((sum, month) => sum + month.total, 0);
  const real = { ...forecast, totalAnnualCost, monthlyAverage: totalAnnualCost / 12, monthlyForecasts, categoryBreakdowns: budgetForecasterService.generateCategoryBreakdowns(home, totalAnnualCost) };
  const result = maintenanceBudgetFromView(real, 'p', null, { year: 2027, month: 2, total: 412.4, count: 3 });
  for (const question of ['Show my budget planner', 'How much should we budget for home maintenance this year?', 'What is our yearly maintenance budget?']) {
    const verdict = validateAskSemanticAnswerRelevance({ question, operationId: 'MAINTENANCE_BUDGET_FORECAST', result });
    assert.equal(verdict.outcome, 'PASS', `${question} ${JSON.stringify(verdict)}`);
  }
});

test('only the person’s own upkeep expenses outside projects are added up, and a failed read is not zero', async (t) => {
  let where;
  const stub = prisma.expense.aggregate;
  t.after(() => { prisma.expense.aggregate = stub; });
  prisma.expense.aggregate = async (args) => { where = args.where; return { _sum: { amount: '120.50' }, _count: 2 }; };
  assert.deepEqual(await recordedUpkeepThisYear('p', 'u', new Date('2027-03-10T00:00:00Z')), { year: 2027, month: 2, total: 120.5, count: 2 });
  assert.equal(where.projectId, null);
  assert.deepEqual(where.homeownerProfile, { userId: 'u' });
  assert.deepEqual(where.category, { in: UPKEEP_EXPENSE_CATEGORIES });
  prisma.expense.aggregate = async () => { throw new Error('down'); };
  assert.equal(await recordedUpkeepThisYear('p', 'u'), null);
});

test('a day due today is not late', () => {
  const day = (value) => new Date(`${value}T00:00:00.000Z`);
  assert.equal(nextDate('Dues', day('2027-03-04'), new Date('2027-03-05T04:00:00Z')).overdue, false);
  assert.deepEqual(nextDate('Dues', day('2027-03-04'), new Date('2027-03-05T13:00:00Z')), { title: 'Dues', date: '2027-03-04', overdue: true });
});
