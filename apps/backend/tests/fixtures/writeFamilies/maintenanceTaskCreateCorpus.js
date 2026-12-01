// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the MAINTENANCE_TASK_CREATE write family. Labels were written from the family's documented inputs (task title, priority, due date as an
// explicit date, estimated cost, recurrence) BEFORE the router and the proposal builder were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const EXISTING = [{ id: 't-existing', propertyId: 'p1', title: 'Clean gutters', status: 'PENDING', updatedAt: at, actionKey: null }];

const clear = (message, expected) => ({ kind: 'CLEAR', message, expected });
const CLEAR = [
  clear('Add a task to clean the gutters', { title: 'Clean the gutters', priority: 'MEDIUM' }),
  clear('Create a maintenance task to flush the water heater', { title: 'Flush the water heater', priority: 'MEDIUM' }),
  clear('Add a task to replace the furnace filter every month', { title: 'Replace the furnace filter', priority: 'MEDIUM', isRecurring: true, frequency: 'MONTHLY' }),
  clear('Create a task to test the smoke detectors every year', { title: 'Test the smoke detectors', priority: 'MEDIUM', isRecurring: true, frequency: 'ANNUALLY' }),
  clear('Add a task to service the HVAC system quarterly', { title: 'Service the HVAC system', priority: 'MEDIUM', isRecurring: true, frequency: 'QUARTERLY' }),
  clear('Remind me to inspect the roof on 2026-10-15', { title: 'Inspect the roof', priority: 'MEDIUM', nextDueDate: '2026-10-15' }),
  clear('Add a task to clean the dryer vent on 2026-11-01', { title: 'Clean the dryer vent', priority: 'MEDIUM', nextDueDate: '2026-11-01' }),
  clear('Create a task to drain the sump pump by 2026-12-05', { title: 'Drain the sump pump', priority: 'MEDIUM', nextDueDate: '2026-12-05' }),
  clear('Add an urgent task to fix the leaking faucet', { title: 'Fix the leaking faucet', priority: 'URGENT' }),
  clear('Create a high priority task to repair the garage door', { title: 'Repair the garage door', priority: 'HIGH' }),
  clear('Add a low priority task to touch up the paint', { title: 'Touch up the paint', priority: 'LOW' }),
  clear('Add a task to service the furnace estimated cost $150', { title: 'Service the furnace', priority: 'MEDIUM', estimatedCostUsd: 150 }),
  clear('Create a task to replace the water heater anode estimated cost $1,200.50', { title: 'Replace the water heater anode', priority: 'MEDIUM', estimatedCostUsd: 1200.5 }),
  clear('Schedule a maintenance task to inspect the chimney on 2026-10-20 high priority', { title: 'Inspect the chimney', priority: 'HIGH', nextDueDate: '2026-10-20' }),
  clear('Set up a task to change the HVAC filter every 3 months', { title: 'Change the HVAC filter', priority: 'MEDIUM', isRecurring: true, frequency: 'QUARTERLY' }),
  clear('Add a task to check the sprinklers twice a year', { title: 'Check the sprinklers', priority: 'MEDIUM', isRecurring: true, frequency: 'SEMI_ANNUALLY' }),
  clear('I need to add a task to seal the deck on 2026-11-10', { title: 'Seal the deck', priority: 'MEDIUM', nextDueDate: '2026-11-10' }),
  clear('Please add a task to wash the windows weekly', { title: 'Wash the windows', priority: 'MEDIUM', isRecurring: true, frequency: 'WEEKLY' }),
  clear('Create a task to winterize the hose bibs on 2026-10-30 urgent', { title: 'Winterize the hose bibs', priority: 'URGENT', nextDueDate: '2026-10-30' }),
  clear('Add a task to replace the batteries in the thermostat', { title: 'Replace the batteries in the thermostat', priority: 'MEDIUM' }),
];

// Not enough to propose safely: the right behavior is a focused question (the input form) and no proposal.
const ambiguous = (message, expectStatus) => ({ kind: 'AMBIGUOUS', message, expectStatus });
const AMBIGUOUS = [
  ambiguous('Add a task', 'NEEDS_CONTEXT'),
  ambiguous('Create a maintenance task', 'NEEDS_CONTEXT'),
  ambiguous('I want to add a new task', 'NEEDS_CONTEXT'),
  ambiguous('Add a maintenance item', 'NEEDS_CONTEXT'),
];

// Requests that are not "create a new task": no creation proposal.
const NEGATIVE = [
  'What maintenance is pending?', 'When is the gutter cleaning due?', 'Reschedule Clean gutters to 2026-10-15', 'Mark Clean gutters as done', 'Delete the Clean gutters task',
  'How do I clean gutters?', 'Which tasks are overdue?', 'Show me the Clean gutters task', 'Set Clean gutters to high priority', 'What does it cost to service an HVAC system?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, EXISTING, CLEAR, AMBIGUOUS, NEGATIVE });
