// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §3): the right operation answered, but not the question asked.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { currentRateAnswer, parseRateThreshold } = require('../../src/services/ask/handlers/refinance.handler.ts');
const { trackedProjectsFromView, projectListFocus } = require('../../src/services/ask/handlers/projectTracker.handler.ts');
const { budgetHorizonYears, maintenanceBudgetFromView } = require('../../src/services/ask/handlers/applianceOracleBudget.handler.ts');
const { upgradeValueQuestion } = require('../../src/services/ask/handlers/homeUpgradePlanner.handler.ts');
const { RENT_FIGURE_QUESTION } = require('../../src/services/ask/handlers/sellHoldRent.handler.ts');
const { ENVIRONMENT_FREEZE_QUESTION, ENVIRONMENT_AIR_QUALITY_QUESTION } = require('../../src/services/ask/handlers/environmentReport.handler.ts');
const { plantTypedConstraints } = require('../../src/services/ask/handlers/plantRecommendations.handler.ts');
const { materialCategoryFromMessage } = require('../../src/services/ask/support/materialSpecSearch.ts');
const { majorEventKind, askedRenovationProject } = require('../../src/services/ask/handlers/capitalPlanning.handler.ts');
const { WORK_ITEMS_SNOOZED_PATTERN } = require('../../src/services/ask/handlers/homeWorkItems.handler.ts');

const route = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation?.operationId;

test('routing: a single home fact, what the system noticed, and when the roof needs replacing reach the operation that answers them', () => {
  assert.equal(route('how many bathrooms do i have'), 'DATA_POINT_READ');
  assert.equal(route('what has the system noticed about my home'), 'INTELLIGENCE_ENVELOPE_QUERY');
  assert.equal(route('when will my roof need replacing'), 'CAPITAL_ITEM_FUNDING_GOAL');
});

test('refinance: "what is the current mortgage rate" answers with the rate; an alert request asks only for the threshold', () => {
  const snapshot = { date: new Date('2026-12-11T12:00:00Z'), rate30yr: 6.21, rate15yr: 5.48, source: 'Freddie Mac PMMS' };
  const answer = currentRateAnswer('what is the current mortgage rate', snapshot);
  assert.equal(answer.status, 'ANSWERED');
  assert.match(answer.blocks[0].title, /6\.21%/);
  const alert = currentRateAnswer('alert me when rates drop', snapshot);
  assert.notEqual(alert.status, 'ANSWERED');
  assert.match(JSON.stringify(alert), /6\.21%/, 'the rate is still shown while asking for the threshold');
  assert.equal(parseRateThreshold('tell me when rates fall below 5.5 percent'), 5.5);
});

test('projects: completed and contractor questions lead with what was asked', () => {
  const p = (id, o) => ({ id, name: id, projectType: 'CUSTOM', status: 'IN_PROGRESS', contractorName: null, fulfillmentMode: 'PROFESSIONAL', currentContractAmountCents: null, paidToDateCents: 0, expectedEndDate: null, warrantyExpiresAt: null, createdAt: new Date(), updatedAt: new Date(), ...o });
  const rows = [p('Kitchen remodel', { contractorName: 'Apex Builders' }), p('Fence', { fulfillmentMode: 'DIY' }), p('HVAC replacement', { status: 'COMPLETED', paidToDateCents: 1_150_000 })];
  assert.equal(projectListFocus('list completed projects'), 'COMPLETED');
  assert.equal(projectListFocus('what contractors am i working with'), 'CONTRACTORS');
  assert.equal(projectListFocus('show my projects'), null);
  const done = trackedProjectsFromView(rows, 'p1', true, 'COMPLETED');
  assert.equal(done.blocks[0].title, '1 completed project: HVAC replacement');
  const who = trackedProjectsFromView(rows, 'p1', true, 'CONTRACTORS');
  assert.equal(who.blocks[0].title, 'You are working with Apex Builders');
  assert.match(who.blocks[0].body, /1 is DIY/);
  assert.equal(trackedProjectsFromView(rows, 'p1', true).blocks[0].title, '2 active projects, 1 completed', 'the plain list is unchanged');
});

test('budget: "over the next 5 years" leads with the five-year total, at today’s prices', () => {
  assert.equal(budgetHorizonYears('how much budget i need over the next 5 years'), 5);
  assert.equal(budgetHorizonYears('what is my maintenance budget'), null);
  const forecast = { totalAnnualCost: 4200, monthlyAverage: 350, confidenceLevel: 70, categoryBreakdowns: [], monthlyForecasts: [], yearBuiltAssumed: false };
  assert.match(maintenanceBudgetFromView(forecast, 'p1', 5).blocks[0].title, /\$21,000 over 5 years/);
  assert.match(maintenanceBudgetFromView(forecast, 'p1').blocks[0].title, /\$4,200 a year/);
});

test('direct questions: rent figure, freeze, air quality, upgrade value', () => {
  assert.ok(RENT_FIGURE_QUESTION.test('how much rent can i charge'));
  assert.ok(!RENT_FIGURE_QUESTION.test('should i sell or rent my house'));
  assert.ok(ENVIRONMENT_FREEZE_QUESTION.test('is it going to freeze tonight'));
  assert.ok(ENVIRONMENT_AIR_QUALITY_QUESTION.test('air quality today'));
  assert.deepEqual(upgradeValueQuestion('how much value does a new roof add'), { subjects: ['roof'], resale: true });
  assert.deepEqual(upgradeValueQuestion('compare solar vs heat pump upgrades'), { subjects: ['solar', 'heat pump'], resale: false });
  assert.equal(upgradeValueQuestion('show my upgrade planner'), null);
});

test('typed constraints: plant room + pets, material type, major event, named renovation, snoozed work', () => {
  const plants = plantTypedConstraints('pet safe plants for the living room', [{ id: 'r1', name: 'Living Room' }, { id: 'r2', name: 'Bedroom' }]);
  assert.equal(plants.roomId, 'r1');
  assert.equal(plants.petSafe, true);
  assert.equal(materialCategoryFromMessage('what flooring do i have'), 'FLOORING');
  assert.equal(majorEventKind('we are having a baby'), 'NEW_BABY');
  assert.match(String(askedRenovationProject('do i need a permit for my kitchen remodel')), /kitchen/i);
  assert.ok(WORK_ITEMS_SNOOZED_PATTERN.test('which work items are snoozed'));
});
