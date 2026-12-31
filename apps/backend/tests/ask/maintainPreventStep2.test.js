const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { forecastTaskPrefill, forecastHasTask, MAINTENANCE_FORECAST_ADD_ACTION } = require('../../src/services/ask/support/maintenanceForecastAdd.ts');
const { MaintenanceTaskWorkflowInputSchema } = require('../../src/services/ask/support/commandInputs.ts');
const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { CARD_ENTRY_BINDINGS } = require('../../src/services/ask/askCapabilityBindings.ts');
const { habitActionsAllowed } = require('../../src/services/ask/handlers/homeHabitCoach.handler.ts');
const { plantCareOutlookFromView } = require('../../src/services/ask/handlers/plantAdvisor.handler.ts');

const need = (over = {}) => ({ id: 'f1', taskName: 'Filter Change', predictedDate: new Date('2027-03-01T00:00:00Z'), priority: 4, intervalMonths: 3, reasoning: 'Every three months.', inventoryItem: { id: 'i1', name: 'Furnace' }, ...over });

test('a forecast need fills in the task form with values the form accepts, for its item', () => {
  const prefill = forecastTaskPrefill(need(), '2026-12-31');
  assert.deepEqual(prefill, { title: 'Filter Change for Furnace', priority: 'HIGH', nextDueDate: '2027-03-01', isRecurring: true, frequency: 'QUARTERLY', inventoryItemId: 'i1', description: 'Every three months.' });
  assert.equal(MaintenanceTaskWorkflowInputSchema.safeParse(prefill).success, true);
});

test('a need already past due starts today, and an interval with no matching repeat is one-time', () => {
  const prefill = forecastTaskPrefill(need({ predictedDate: new Date('2026-09-15T00:00:00Z'), intervalMonths: 9 }), '2026-12-31');
  assert.equal(prefill.nextDueDate, '2026-12-31');
  assert.equal(prefill.isRecurring, false);
  assert.equal(prefill.frequency, undefined);
});

test('a need with an open task for the same item is not offered again', () => {
  assert.equal(forecastHasTask(need(), [{ title: 'Filter change for Furnace', inventoryItemId: 'i1' }]), true);
  assert.equal(forecastHasTask(need(), [{ title: 'Filter change', inventoryItemId: 'i2' }]), false);
  assert.equal(forecastHasTask(need(), [{ title: 'Tune-up', inventoryItemId: 'i1' }]), false);
  assert.match(MAINTENANCE_FORECAST_ADD_ACTION.message, /tasks/);
});

test('the questions Explore sends are in a homeowner\'s words and still reach their answers', () => {
  for (const id of ['status-board', 'plant-advisor', 'oracle']) {
    const { message, operationId } = CARD_ENTRY_BINDINGS[id];
    assert.doesNotMatch(message, /oracle|status board|outlook/i);
    assert.equal(resolveAskOperation(message).operationId, operationId, message);
  }
  assert.equal(resolveAskOperation('Show my status board').operationId, 'HOME_STATUS_BOARD', 'the old words still work');
});

test('with no plants, adding one comes first; with plants, it follows finding one', () => {
  const view = { plants: [], zones: [], careRecommendations: [], gardenRecommendations: [], sourceStatus: { weather: 'OK' }, applicability: { outdoor: { status: 'APPLICABLE', reasonCodes: [] } } };
  const actions = plantCareOutlookFromView(view, 'p1', true).blocks[0].actions;
  assert.deepEqual(actions.map((a) => [a.label, a.style]), [['Add a plant', 'PRIMARY'], ['Find plants for a room', 'SECONDARY']]);
  const grown = plantCareOutlookFromView({ ...view, plants: [{ id: 'x' }] }, 'p1', true).blocks[0].actions;
  assert.deepEqual(grown.map((a) => a.label), ['Find plants for a room', 'Add a plant']);
  assert.ok(habitActionsAllowed({ status: 'ACTIVE' }).length > 1);
});
