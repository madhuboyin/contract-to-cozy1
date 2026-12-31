const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// FRD v1.669: what the "Maintain and Prevent" phone review found wrong in the answers themselves.
const { maintenanceMoney } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { timeLeft, oracleLifespanItem } = require('../../src/services/ask/handlers/applianceOracleBudget.handler.ts');
const { statusBoardFromView } = require('../../src/services/ask/handlers/statusBoard.handler.ts');
const { homeCalendarDeadline, PRIORITY_LIST_CHANNEL_DISPLAY_LIMITS } = require('../../src/services/decisionPlatform/priorityListPolicy.ts');
const { PRIORITY_LIST_MAX_ITEMS } = require('../../src/productFramework/ask/ask.contract.ts');
const { buildSeasonalHomeCareResult, buildSeasonalTaskWalkthrough, seasonalTemplateByKey, seasonalAssetFreeTasks } = require('../../src/services/ask/support/seasonalHomeCare.ts');

test('an amount keeps its cents, and a whole amount has none', () => {
  assert.equal(maintenanceMoney(1199.5), '$1,199.50');
  assert.equal(maintenanceMoney(1200), '$1,200');
  assert.equal(maintenanceMoney(null), null);
});

test('the time left agrees with the date beside it, and no chance of failing is stated', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  assert.equal(timeLeft(new Date('2027-12-20T00:00:00Z'), now), 'About 1 year left');
  assert.equal(timeLeft(new Date('2028-12-20T00:00:00Z'), now), 'About 2 years left');
  assert.equal(timeLeft(new Date('2027-05-31T00:00:00Z'), now), 'About 5 months left');
  const item = oracleLifespanItem({
    applianceName: 'DISHWASHER', currentAge: 9, expectedLife: 10, remainingLife: 1, failureRisk: 35, urgency: 'HIGH', estimatedFailureDate: new Date(Date.now() + 365 * 86_400_000),
    replacementCost: 900, maintenanceImpact: 'Plan to replace it within a year', inventoryItemId: 'i1', typicalLifeYears: { min: 8, max: 12 },
  }, 0);
  assert.equal(item.statusLabel, 'High risk');
  assert.equal(item.meta[0], '9 years old; most last about 10 years');
  assert.doesNotMatch(JSON.stringify(item), /%/);
});

test('an item with an install date and no purchase date says both, and asks for the purchase date', () => {
  const result = statusBoardFromView({ items: [{
    id: 'h1', inventoryItemId: 'inv1', displayName: 'Dryer', category: 'APPLIANCE', condition: 'GOOD', recommendation: 'OK', ageYears: null, computedReasons: [],
    needsInstallDateForPrediction: true, recordedInstalledOn: '2019-07-01T00:00:00.000Z',
  }], pagination: { total: 1 } }, 'p1', true);
  const row = result.blocks.find((block) => block.id === 'status-board-items').sections.flatMap((section) => section.items)[0];
  assert.match(row.description, /^Installed Jul 1, 2019\. Add the purchase date/);
  assert.equal(row.timingLabel, 'Purchase date needed');
  assert.equal(row.actions[0].message, 'Correct the purchase date of this inventory item.');
});

test('an action is due on the day the home’s calendar has it', () => {
  // 9 pm on Dec 28 in New York is already Dec 29 in UTC.
  assert.equal(homeCalendarDeadline('2026-12-29T02:00:00.000Z', 'America/New_York'), '2026-12-28T23:59:59.000Z');
  // A day with no time of its own stays that day.
  assert.equal(homeCalendarDeadline('2026-12-29T00:00:00.000Z', 'America/New_York'), '2026-12-29T23:59:59.000Z');
  assert.equal(homeCalendarDeadline(null, 'America/New_York'), null);
});

test('the answer carries every action it counts, as far as its contract allows', () => {
  assert.equal(PRIORITY_LIST_CHANNEL_DISPLAY_LIMITS.ASK, PRIORITY_LIST_MAX_ITEMS);
});

test('the seasonal list is the home’s own when it could be matched, and says what was left out and why', () => {
  const now = new Date('2026-04-15T12:00:00Z');
  const tasks = seasonalAssetFreeTasks('SPRING', 'COLD').slice(0, 2);
  assert.equal(tasks.length, 2);
  const input = { zipCode: '60601', savedClimateRegion: 'COLD', now, focus: 'THIS_SEASON', setup: { canSetUp: true, checklist: null, isPrimaryHolder: true, canManage: true },
    personal: { tasks, leftOut: [
      { title: 'Feed the lawn', status: 'UNKNOWN', reasonCode: 'LAWN_PRESENCE_UNKNOWN' }, { title: 'Open the pool', status: 'NOT_APPLICABLE', reasonCode: 'POOL_SPA_NOT_PRESENT' },
      { title: 'Clean gutters', status: 'NOT_APPLICABLE', reasonCode: 'ACTIVE_TASK_EXISTS' },
    ] } };
  const result = buildSeasonalHomeCareResult(input);
  const list = result.blocks.find((block) => block.id === 'seasonal-home-care-tasks');
  assert.deepEqual(list.sections.flatMap((section) => section.items).map((item) => item.id).sort(), tasks.map((task) => task.taskKey).sort());
  const left = result.blocks.find((block) => block.id === 'seasonal-home-care-left-out');
  assert.equal(left.title, '3 other spring tasks are not on this list');
  assert.match(left.body, /Not recorded yet: a lawn \(Feed the lawn\)\./);
  assert.match(left.body, /This home doesn’t have a pool or spa \(Open the pool\)\./);
  assert.match(left.body, /Already in your maintenance \(Clean gutters\)\./);
  assert.doesNotMatch(result.blocks.find((block) => block.id === 'seasonal-home-care-boundary').body, /general guidance/);
  // Its walkthrough finds the same tasks.
  assert.ok(buildSeasonalTaskWalkthrough({ ...input, taskKey: tasks[1].taskKey }));
  assert.ok(seasonalTemplateByKey(tasks[0].taskKey));
});
