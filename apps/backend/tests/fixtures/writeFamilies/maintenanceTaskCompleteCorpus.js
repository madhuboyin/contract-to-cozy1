// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the MAINTENANCE_TASK_COMPLETE write family. Labels were written from what a homeowner would say and from the family's documented inputs (which open task,
// an optional actual cost, a project follow-up outcome) BEFORE the router and the proposal builder were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const task = (id, title, extra = {}) => ({ id, propertyId: 'p1', title, status: 'PENDING', priority: 'MEDIUM', nextDueDate: new Date('2026-10-01T00:00:00.000Z'), isRecurring: false, frequency: null, actionKey: null, snoozedUntil: null, completionMetadata: null, lastCompletedDate: null, actualCost: null, updatedAt: at, createdAt: at, inventoryItem: null, room: null, ...extra });

const TASKS = [
  task('t-gutters', 'Clean gutters'),
  task('t-filter', 'Replace furnace filter', { status: 'IN_PROGRESS', isRecurring: true, frequency: 'MONTHLY' }),
  task('t-hvac', 'Service HVAC system'),
  task('t-heater', 'Flush water heater'),
  task('t-shingles', 'Inspect roof shingles'),
  task('t-flashing', 'Inspect roof flashing'),
  task('t-followup', 'Verify roof repair', { actionKey: 'project:abc:follow-up' }),
  task('t-smoke', 'Test smoke detectors', { status: 'COMPLETED' }),
  task('t-chimney', 'Inspect chimney', { status: 'CANCELLED' }),
];

const clear = (message, taskId, expected = {}) => ({ kind: 'CLEAR', message, taskId, expected });
const CLEAR = [
  clear('Mark Clean gutters as done', 't-gutters'),
  clear('Mark the Clean gutters task complete', 't-gutters'),
  clear('I finished the Service HVAC system task', 't-hvac'),
  clear('Complete the Flush water heater task', 't-heater'),
  clear('Mark Replace furnace filter as complete', 't-filter'),
  clear('I completed Replace furnace filter, actual cost $12', 't-filter', { actualCostUsd: 12 }),
  clear('Mark Flush water heater done, it cost me $85.50', 't-heater', { actualCostUsd: 85.5 }),
  clear('Mark Service HVAC system as done, actual cost was $1,250', 't-hvac', { actualCostUsd: 1250 }),
  clear('Check off Clean gutters', 't-gutters'),
  clear('We finished the Clean gutters task', 't-gutters'),
  clear('Finish the Service HVAC system task', 't-hvac'),
  clear('Complete Flush water heater', 't-heater'),
  clear('Mark the Verify roof repair task complete, it is working as expected', 't-followup', { outcomeHealth: 'CONFIRMED_HEALTHY' }),
  clear('Mark Verify roof repair as done, it failed again', 't-followup', { outcomeHealth: 'FAILED' }),
  clear('Complete the Verify roof repair task, it still needs attention', 't-followup', { outcomeHealth: 'NEEDS_ATTENTION' }),
  clear('Mark the Inspect roof shingles task as done', 't-shingles'),
  clear('Mark Inspect roof flashing complete', 't-flashing'),
  clear('I finished the Replace furnace filter task for $9.99', 't-filter', { actualCostUsd: 9.99 }),
];

// Not enough to propose safely: the right behavior is one focused question and no proposal.
const ambiguous = (message, expectStatus) => ({ kind: 'AMBIGUOUS', message, expectStatus });
const AMBIGUOUS = [
  ambiguous('Mark it done', 'NEEDS_ENTITY'),
  ambiguous('Complete the task', 'NEEDS_ENTITY'),
  ambiguous('Mark the roof task as done', 'NEEDS_ENTITY'),
  ambiguous('Mark the Dentist appointment task as done', 'NEEDS_ENTITY'),
  ambiguous('Mark Test smoke detectors as done', 'NEEDS_ENTITY'),
  ambiguous('Mark Inspect chimney as complete', 'NEEDS_ENTITY'),
  ambiguous('Mark the Verify roof repair task complete', 'NEEDS_CONTEXT'),
];

// Requests that are not "complete an existing task": no completion proposal.
const NEGATIVE = [
  'What maintenance is pending?', 'Create a task to clean the gutters', 'Reschedule Clean gutters to 2026-10-15', 'Delete the Clean gutters task', 'How do I know when a task is done?',
  'Show my completed tasks', 'Which tasks did I finish last month?', 'Set Clean gutters to high priority', 'Reopen Test smoke detectors', 'Is it done yet?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, TASKS, CLEAR, AMBIGUOUS, NEGATIVE });
