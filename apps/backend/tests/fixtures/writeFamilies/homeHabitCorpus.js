// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the HOME_HABIT_UPDATE write family (acting on a Home Habit Coach habit by typed text). A typed request names one habit in words and one action
// (mark done, snooze, skip, stop suggesting, add to routine); it opens the same confirmation the habit's buttons open, and the habit changes only after that card is confirmed. Labels were written from what a
// homeowner means BEFORE the router and the parser were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const updatedAt = new Date('2026-08-01T00:00:00.000Z');
const habit = (id, title, over = {}) => ({ id, status: 'ACTIVE', snoozedUntil: null, linkedMaintenanceTaskId: null, updatedAt, titleOverride: null, habitTemplate: { title, safetyTier: 'LOW_CONSEQUENCE', cadence: 'MONTHLY' }, ...over });
const HABITS = [habit('h-gutter', 'Gutter cleaning'), habit('h-smoke', 'Smoke detector test'), habit('h-filter', 'Furnace filter replacement'), habit('h-dryer', 'Dryer vent cleaning'), habit('h-flush', 'Water heater flush'), habit('h-routine', 'Sump pump check', { linkedMaintenanceTaskId: 't1' })];

const clear = (message, habitId, action) => ({ kind: 'CLEAR', message, expected: { habitId, action } });
const CLEAR = [
  clear('Mark the gutter cleaning habit as done', 'h-gutter', 'COMPLETE'),
  clear('I did the smoke detector test habit', 'h-smoke', 'COMPLETE'),
  clear('Snooze the furnace filter habit for a week', 'h-filter', 'SNOOZE'),
  clear('Skip the dryer vent habit', 'h-dryer', 'SKIP'),
  clear('Stop suggesting the water heater flush habit', 'h-flush', 'DISMISS'),
  clear('Add the water heater flush habit to my maintenance routine', 'h-flush', 'ADOPT'),
  clear('Dismiss the gutter cleaning habit', 'h-gutter', 'DISMISS'),
  clear('Mark my smoke detector habit done', 'h-smoke', 'COMPLETE'),
  clear('Please snooze the dryer vent cleaning habit', 'h-dryer', 'SNOOZE'),
  clear('Can you skip the furnace filter habit for now', 'h-filter', 'SKIP'),
  clear('Hide the smoke detector test habit', 'h-smoke', 'DISMISS'),
  clear('Move the furnace filter replacement habit into my routine', 'h-filter', 'ADOPT'),
  clear('We finished the gutter habit', 'h-gutter', 'COMPLETE'),
  clear('Postpone the water heater habit', 'h-flush', 'SNOOZE'),
  clear('I need to skip the smoke detector habit', 'h-smoke', 'SKIP'),
  clear('Complete the dryer vent habit', 'h-dryer', 'COMPLETE'),
  clear('Mark the water heater flush habit complete', 'h-flush', 'COMPLETE'),
  clear('Never suggest the furnace filter habit again', 'h-filter', 'DISMISS'),
  clear('Add my gutter cleaning habit to the maintenance schedule', 'h-gutter', 'ADOPT'),
  clear('Snooze the smoke detector habit', 'h-smoke', 'SNOOZE'),
];

// The habit cannot be told from the words: a boundary listing the person's own habits, never a guessed habit and never a confirmation.
const ambiguous = (message) => ({ kind: 'AMBIGUOUS', message });
const AMBIGUOUS = [ambiguous('Mark this habit done'), ambiguous('Snooze the cleaning habit'), ambiguous('Skip the basement humidity habit'), ambiguous('Stop suggesting the habit')];

// Not "act on a habit": no habit confirmation.
const NEGATIVE = [
  'Mark the furnace filter task done', 'Snooze the gutter task', 'Show my home habits', 'What habits do I have?', 'Add a habit of walking the dog', 'Turn off the habit coach', 'Change my habit coach settings',
  'Mark the dishwasher repair as done', 'Add the gutter cleaning to my maintenance tasks', 'Skip this month\'s HVAC service', 'Snooze my reminders', 'How do I build a good habit?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ updatedAt, HABITS, CLEAR, AMBIGUOUS, NEGATIVE });
