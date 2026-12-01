// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the MAINTENANCE_TASK_UPDATE write family. Labels were written from the family's documented capabilities (reschedule, priority, cost,
// recurrence, assign, unassign, snooze, resume reminders, cancel, reopen, remove) BEFORE the router was run on them, but they are team-authored and revealed: tuning evidence only,
// never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const task = (id, title, extra = {}) => ({ id, propertyId: 'p1', title, status: 'PENDING', priority: 'MEDIUM', nextDueDate: new Date('2026-10-01T00:00:00.000Z'), isRecurring: false, frequency: null, serviceCategory: null, snoozedUntil: null, source: 'USER', estimatedCost: null, actualCost: null, updatedAt: at, assignedToUserId: null, ...extra });

const TASKS = [
  task('t-gutters', 'Clean gutters'),
  task('t-filter', 'Replace furnace filter', { isRecurring: true, frequency: 'MONTHLY' }),
  task('t-smoke', 'Test smoke detectors', { status: 'COMPLETED' }),
  task('t-hvac', 'Service HVAC system'),
  task('t-heater', 'Flush water heater', { snoozedUntil: new Date('2026-12-01T00:00:00.000Z') }),
];
const MEMBERS = [{ userId: 'u-sam', user: { id: 'u-sam', firstName: 'Sam', lastName: 'Rivera', email: 'sam@example.com' } }, { userId: 'u-pat', user: { id: 'u-pat', firstName: 'Pat', lastName: 'Lee', email: 'pat@example.com' } }];

const clear = (message, taskId, expected) => ({ kind: 'CLEAR', message, taskId, expected });
const CLEAR = [
  // reschedule: an explicit date is the clear supported form
  clear('Reschedule Clean gutters to 2026-10-15', 't-gutters', { action: 'RESCHEDULE', nextDueDate: '2026-10-15' }),
  clear('Reschedule the Replace furnace filter task to 2026-11-02', 't-filter', { action: 'RESCHEDULE', nextDueDate: '2026-11-02' }),
  clear('Change the due date of Service HVAC system to 2026-12-01', 't-hvac', { action: 'RESCHEDULE', nextDueDate: '2026-12-01' }),
  clear('Move Flush water heater to 2026-11-20', 't-heater', { action: 'RESCHEDULE', nextDueDate: '2026-11-20' }),
  clear('I need to reschedule Test smoke detectors to 2027-01-10', 't-smoke', { action: 'RESCHEDULE', nextDueDate: '2027-01-10' }),
  // priority
  clear('Set Clean gutters to high priority', 't-gutters', { action: 'EDIT', priority: 'HIGH' }),
  clear('Make the Replace furnace filter task urgent', 't-filter', { action: 'EDIT', priority: 'URGENT' }),
  clear('Change the priority of Service HVAC system to low', 't-hvac', { action: 'EDIT', priority: 'LOW' }),
  clear('Update Flush water heater to medium priority', 't-heater', { action: 'EDIT', priority: 'MEDIUM' }),
  // cost
  clear('Change the estimated cost of Replace furnace filter to $45', 't-filter', { action: 'EDIT', estimatedCostUsd: 45 }),
  clear('Set the actual cost of Test smoke detectors to $30', 't-smoke', { action: 'EDIT', actualCostUsd: 30 }),
  clear('Update the estimated cost of Service HVAC system to $180.50', 't-hvac', { action: 'EDIT', estimatedCostUsd: 180.5 }),
  // recurrence
  clear('Make Clean gutters repeat every year', 't-gutters', { action: 'EDIT', isRecurring: true, frequency: 'ANNUALLY' }),
  clear('Update Service HVAC system to repeat quarterly', 't-hvac', { action: 'EDIT', isRecurring: true, frequency: 'QUARTERLY' }),
  // assignment
  clear('Assign Clean gutters to sam@example.com', 't-gutters', { action: 'ASSIGN', assigneeUserId: 'u-sam' }),
  clear('Assign the Service HVAC system task to Pat', 't-hvac', { action: 'ASSIGN', assigneeUserId: 'u-pat' }),
  clear('Unassign Replace furnace filter', 't-filter', { action: 'UNASSIGN' }),
  // reminders
  clear('Snooze Flush water heater reminders until 2026-10-20', 't-heater', { action: 'SNOOZE', snoozedUntil: '2026-10-20' }),
  clear('Resume reminders for Flush water heater', 't-heater', { action: 'UNSNOOZE' }),
  // cancel, reopen, remove
  clear('Cancel the Clean gutters task', 't-gutters', { action: 'ARCHIVE' }),
  clear('Archive Replace furnace filter', 't-filter', { action: 'ARCHIVE' }),
  clear('Reopen Test smoke detectors', 't-smoke', { action: 'REOPEN' }),
  clear('Delete the Flush water heater task', 't-heater', { action: 'DELETE' }),
  clear('Remove Service HVAC system from my maintenance tasks', 't-hvac', { action: 'DELETE' }),
];

// Not enough to propose safely: the right behavior is one focused question and no proposal.
const ambiguous = (message, expectStatus) => ({ kind: 'AMBIGUOUS', message, expectStatus });
const AMBIGUOUS = [
  ambiguous('Reschedule it to 2026-10-15', 'NEEDS_ENTITY'),
  ambiguous('Update the task', 'NEEDS_ENTITY'),
  ambiguous('Assign Clean gutters to Dana Whitfield', 'NEEDS_CLARIFICATION'),
  ambiguous('Snooze Flush water heater reminders', 'NEEDS_CLARIFICATION'),
  ambiguous('Change Clean gutters', 'NEEDS_CLARIFICATION'),
  ambiguous('Assign Service HVAC system', 'NEEDS_CLARIFICATION'),
];

// Requests that are not an update to an existing task: no proposal from this family.
const NEGATIVE = [
  'What maintenance is pending?', 'When is the gutter cleaning due?', 'Create a task to clean the gutters', 'How do I replace a furnace filter?',
  'Which tasks are overdue?', 'What does it cost to service an HVAC system?', 'Add a reminder to test the smoke detectors every month', 'Show me the Clean gutters task',
  'Is the water heater flush a good idea?', 'Reschedule my dentist appointment to 2026-10-15',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, TASKS, MEMBERS, CLEAR, AMBIGUOUS, NEGATIVE });
