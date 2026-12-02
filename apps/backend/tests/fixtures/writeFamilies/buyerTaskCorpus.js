// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the BUYER_TASK_CREATE, BUYER_TASK_COMPLETE and BUYER_TASK_UPDATE write families (closing-plan tasks by typed text). Each typed request is a proposal: a review card for
// one task (never a write). Labels were written from what a homeowner means BEFORE the router and the parsers were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const task = (id, title, over = {}) => ({ id, title, description: null, status: 'PENDING', applicability: 'APPLICABLE', priority: 'NOW', dueAt: null, userEditedAt: null, assignedToUserId: null, ...over });
const TASKS = [task('t-appraisal', 'Order the appraisal'), task('t-title', 'Complete the title search'), task('t-survey', 'Order the survey'), task('t-insurance', 'Bind homeowners insurance'), task('t-walk', 'Schedule the final walkthrough'),
  task('t-movers', 'Book the movers'), task('t-escrow', 'Deposit earnest money into escrow'), task('t-lender', 'Lock the loan with the lender')];
const MEMBERS = [{ userId: 'u1', user: { id: 'u1', firstName: 'Madhu', lastName: 'B', email: 'madhu@example.com' } }, { userId: 'u2', user: { id: 'u2', firstName: 'Sarah', lastName: 'Lee', email: 'sarah@example.com' } }];

const create = (message, title, dueAt = null) => ({ kind: 'CLEAR', message, expected: { title, dueAt } });
const CREATE_CLEAR = [
  create('Add a buyer task to schedule the inspection', 'Schedule the inspection'),
  create('Add a closing task to schedule the final walkthrough', 'Schedule the final walkthrough'),
  create('Create a closing plan task for the title search', 'Title search'),
  create('Add a closing task: confirm insurance', 'Confirm insurance'),
  create('Add a buyer plan task to order the survey', 'Order the survey'),
  create('New closing task to lock the mortgage rate', 'Lock the mortgage rate'),
  create('Add a task to my closing plan to book the movers', 'Book the movers'),
  create('Add get the appraisal done to my closing checklist', 'Get the appraisal done'),
  create('Add a closing checklist item to send the earnest money', 'Send the earnest money'),
  create('Create a buyer task for the final walkthrough by 2026-12-20', 'Final walkthrough', '2026-12-20'),
  create('Please add a closing task to review the loan estimate', 'Review the loan estimate'),
  create('Can you create a buyer task to upload the purchase contract', 'Upload the purchase contract'),
  create('Add a new closing task: order the home warranty', 'Order the home warranty'),
  create('Add transfer the utilities to my closing plan', 'Transfer the utilities'),
  create('Add a closing task to confirm the wire instructions', 'Confirm the wire instructions'),
];
const CREATE_AMBIGUOUS = [{ kind: 'AMBIGUOUS', message: 'Add a closing task' }, { kind: 'AMBIGUOUS', message: 'Create a buyer plan task' }];

const complete = (message, taskId) => ({ kind: 'CLEAR', message, expected: { taskId } });
const COMPLETE_CLEAR = [
  complete('Mark the appraisal task as done', 't-appraisal'),
  complete('Mark the title search closing task complete', 't-title'),
  complete('I finished the survey task', 't-survey'),
  complete('Check off the homeowners insurance task', 't-insurance'),
  complete('Complete the lender closing task', 't-lender'),
  complete('The escrow task is done', 't-escrow'),
  complete('Cross off the movers task', 't-movers'),
  complete('Mark the walkthrough step complete', 't-walk'),
  complete('Mark the order the survey closing task as complete', 't-survey'),
  complete('I completed the appraisal closing task', 't-appraisal'),
  complete('Tick off the title task', 't-title'),
  complete('Finish the movers closing task', 't-movers'),
  complete('The homeowners insurance task is complete', 't-insurance'),
  complete('I have done the walkthrough task', 't-walk'),
  complete('Mark the earnest money escrow task finished', 't-escrow'),
];
const COMPLETE_AMBIGUOUS = [{ kind: 'AMBIGUOUS', message: 'Mark the closing task complete' }, { kind: 'AMBIGUOUS', message: 'Mark the inspection task as done' }];

const update = (message, taskId, action, extra = {}) => ({ kind: 'CLEAR', message, expected: { taskId, action, ...extra } });
const UPDATE_CLEAR = [
  update('Reschedule the appraisal task to 2026-12-20', 't-appraisal', 'RESCHEDULE', { dueAt: '2026-12-20' }),
  update('Move the title task to 2026-12-18', 't-title', 'RESCHEDULE', { dueAt: '2026-12-18' }),
  update('Assign the survey task to Sarah', 't-survey', 'ASSIGN', { assignee: 'u2' }),
  update('Unassign the insurance task', 't-insurance', 'UNASSIGN'),
  update('Push the movers task to 2027-01-05', 't-movers', 'RESCHEDULE', { dueAt: '2027-01-05' }),
  update('Reassign the lender task to sarah@example.com', 't-lender', 'ASSIGN', { assignee: 'u2' }),
  update('Reschedule the walkthrough task to 2026-12-30', 't-walk', 'RESCHEDULE', { dueAt: '2026-12-30' }),
  update('Assign the escrow task to Madhu', 't-escrow', 'ASSIGN', { assignee: 'u1' }),
  update('Move the survey closing task to 2026-12-22', 't-survey', 'RESCHEDULE', { dueAt: '2026-12-22' }),
  update('Unassign the appraisal closing task', 't-appraisal', 'UNASSIGN'),
  update('Postpone the title search task to 2026-12-28', 't-title', 'RESCHEDULE', { dueAt: '2026-12-28' }),
  update('Delay the homeowners insurance task to 2026-12-19', 't-insurance', 'RESCHEDULE', { dueAt: '2026-12-19' }),
  update('Please reassign the movers task to Sarah', 't-movers', 'ASSIGN', { assignee: 'u2' }),
  update('Reschedule the lender closing task to 2027-01-10', 't-lender', 'RESCHEDULE', { dueAt: '2027-01-10' }),
  update('Assign the walkthrough task to sarah@example.com', 't-walk', 'ASSIGN', { assignee: 'u2' }),
];
// A value or a task is missing: one question or a list of the person's own tasks, never a guess and never a card.
const UPDATE_AMBIGUOUS = [{ kind: 'AMBIGUOUS', message: 'Postpone the walkthrough task' }, { kind: 'AMBIGUOUS', message: 'Assign the survey task to Zed' }, { kind: 'AMBIGUOUS', message: 'Reschedule the closing task to 2026-12-20' }];

const NEGATIVE = [
  'What is my next closing task?', 'Show my closing tasks', 'Add a maintenance task to replace the filter', 'Mark the furnace filter task done', 'Reschedule the gutter cleaning task', 'Add a closing date to my purchase',
  'Which closing tasks are overdue?', 'What is left before closing?', 'Add a room called Office', 'Set my purchase date to 2020-03-01', 'Mark this habit done', 'Is my closing at risk?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, TASKS, MEMBERS, CREATE_CLEAR, CREATE_AMBIGUOUS, COMPLETE_CLEAR, COMPLETE_AMBIGUOUS, UPDATE_CLEAR, UPDATE_AMBIGUOUS, NEGATIVE });
