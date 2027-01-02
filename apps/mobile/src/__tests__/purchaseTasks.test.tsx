// Home Buyer review, step 3 (2027-01-01): a purchase task and an inspection finding as they stand now, follow-ups about the open task, and deadlines searched in full.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../api/errors';

const mockTask = jest.fn();
const mockPeople = jest.fn();
const mockFinding = jest.fn();
jest.mock('../services', () => ({ api: { ask: { purchaseTask: (...a: unknown[]) => mockTask(...a), householdPeople: (...a: unknown[]) => mockPeople(...a), inspectionFinding: (...a: unknown[]) => mockFinding(...a) } } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { GroupedListBlock } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
const { TaskFocusContext, taskFollowUp } = require('../ask/taskFollowUp');
const { Composer } = require('../ask/Composer');
const { PurchaseCard } = require('../ask/PurchaseCard');
const { purchaseCard, purchaseTools } = require('../ask/buying');
const { createEndpoints } = require('../api/endpoints');
/* eslint-enable @typescript-eslint/no-require-imports */

const action = (id: string, label: string, message: string, operationId: string) => ({ id, label, message, operationId, interactionType: 'MUTATE_RECORD', style: 'SECONDARY' });
const ACTIONS = [action('buyer-task-complete', 'Mark complete', 'Mark this Buyer Plan task complete.', 'BUYER_TASK_COMPLETE'), action('buyer-task-update', 'Change date or assignment', 'Update this Buyer Plan task.', 'BUYER_TASK_UPDATE')];
const row = (over = {}) => ({ id: 't1', title: 'Order the survey', description: null, meta: ['Due Jan 9, 2027'], status: 'PENDING', href: null, entityType: 'BUYER_TASK', actions: ACTIONS, ...over });
const list = (items: unknown[], over = {}) => ({ type: 'GROUPED_LIST', id: 'buyer-deadlines-list', title: 'Deadlines and blockers', filters: [], actions: [], sections: [{ id: 'upcoming', title: 'Other upcoming tasks', count: items.length, items }], ...over });
const live = (over = {}) => ({
  id: 't1', title: 'Order the survey', status: 'PENDING', phase: 'CLOSING_PREP', applicability: 'APPLICABLE', editable: true, blocking: true, dueAt: '2027-01-09T00:00:00.000Z', description: 'Ask the title company.', statusReason: null,
  whyMatters: 'The lender needs it.', completionCriteria: 'The survey is in your documents.', notes: null, estimatedCostCents: 45000, assignedToUserId: null, assignedTo: null, ...over,
});
const person = (userId: string, firstName: string) => ({ userId, user: { firstName, lastName: null, email: `${userId}@example.com` } });

const show = async (block: unknown, { home = 'p1', from = 'p1' as string | undefined } = {}) => {
  const onAsk = jest.fn(); const onRefine = jest.fn(); const focus = jest.fn();
  await render(
    <UploadHomeContext.Provider value={home}><TaskFocusContext.Provider value={focus}>
      <GroupedListBlock block={block} executionId="e1" pendingUnsupported={false} propertyId={from} onAsk={onAsk} onRefine={onRefine} />
    </TaskFocusContext.Provider></UploadHomeContext.Provider>,
  );
  return { onAsk, onRefine, focus };
};
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.press(screen.getByRole('button', { name })); }); };
const sent = (fn: jest.Mock) => waitFor(() => { expect(fn).toHaveBeenCalled(); return fn.mock.calls[fn.mock.calls.length - 1][0]; });

beforeEach(() => { [mockTask, mockPeople, mockFinding].forEach(m => m.mockReset()); });

describe('a purchase task', () => {
  test('opens as it is now, with why it matters, and is marked complete by its own ID', async () => {
    mockTask.mockResolvedValue(live());
    const { onAsk, focus } = await show(list([row()]));
    await press(/^Order the survey/);
    await screen.findByText('The lender needs it.');
    expect(mockTask).toHaveBeenCalledWith('p1', 't1', expect.anything());
    expect(screen.getByLabelText('Closing: Has to be done before closing')).toBeTruthy();
    expect(screen.getByLabelText('Estimated cost: $450')).toBeTruthy();
    expect(screen.getByLabelText('Assigned to: No one yet')).toBeTruthy();
    expect(focus).toHaveBeenCalledWith({ home: 'p1', executionId: 'e1', taskId: 't1', title: 'Order the survey' });
    await press('Mark complete');
    expect(await sent(onAsk)).toEqual({ message: 'Mark this Buyer Plan task complete.', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'BUYER_TASK_COMPLETE', entityType: 'BUYER_TASK', entityId: 't1' } });
  });

  test('left over after closing, it can be marked not needed; the date and person stay the plain change', async () => {
    mockTask.mockResolvedValue(live());
    const { onAsk } = await show(list([row({ actions: [...ACTIONS, action('buyer-task-not-needed', 'Not needed', 'Mark this Buyer Plan task as not needed', 'BUYER_TASK_UPDATE')] })]));
    await press(/^Order the survey/);
    await screen.findByText('The lender needs it.');
    expect(screen.getByRole('button', { name: 'Change due date' })).toBeTruthy();
    await press('Not needed');
    expect(await sent(onAsk)).toMatchObject({ message: 'Mark this Buyer Plan task as not needed', launchContext: { operationId: 'BUYER_TASK_UPDATE', entityId: 't1' } });
  });

  test('is given to someone in the household, and sent only once someone is chosen', async () => {
    mockTask.mockResolvedValue(live());
    mockPeople.mockResolvedValue([person('u1', 'Sam'), person('u2', 'Alex')]);
    const { onAsk } = await show(list([row()]));
    await press(/^Order the survey/);
    await screen.findByText('Ask the title company.');
    expect(mockPeople).not.toHaveBeenCalled();
    await press('Assign to someone');
    await screen.findByRole('radio', { name: 'Alex' });
    expect(screen.getByRole('button', { name: 'Review assignment' })).toBeDisabled();
    await act(async () => { fireEvent.press(screen.getByRole('radio', { name: 'Alex' })); });
    await press('Review assignment');
    expect(await sent(onAsk)).toMatchObject({ message: 'Assign this Buyer Plan task to u2@example.com', launchContext: { operationId: 'BUYER_TASK_UPDATE', entityId: 't1' } });
  });

  test('finished since the list was made: it says so and offers no change', async () => {
    mockTask.mockResolvedValue(live({ status: 'COMPLETED' }));
    await show(list([row()]));
    await press(/^Order the survey/);
    await screen.findByLabelText('Status: Completed');
    expect(screen.queryByRole('button', { name: 'Mark complete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change due date' })).toBeNull();
  });

  test('a failed read can be tried again; a removed task is said to be gone; neither offers a change', async () => {
    mockTask.mockRejectedValueOnce(new ApiError('down', 500)).mockRejectedValueOnce(new ApiError('Task not found', 404));
    await show(list([row()]));
    await press(/^Order the survey/);
    await screen.findByText(/We couldn’t load this task/);
    expect(screen.queryByRole('button', { name: 'Mark complete' })).toBeNull();
    await press('Try again');
    await screen.findByText('This task is no longer in your purchase plan.');
  });

  test('a viewer reads it and is offered nothing; a task of another home is never read', async () => {
    mockTask.mockResolvedValue(live({ description: null, whyMatters: null }));
    await show(list([row({ actions: [] })]));
    await press(/^Order the survey/);
    await screen.findByLabelText('Status: Pending');
    expect(screen.queryByRole('button', { name: 'Change due date' })).toBeNull();
    await screen.unmount();
    mockTask.mockClear();
    await show(list([row()]), { from: 'p2' });
    await press(/^Order the survey/);
    await screen.findByRole('button', { name: 'Mark complete' });
    expect(mockTask).not.toHaveBeenCalled();
  });
});

describe('an inspection finding', () => {
  const finding = { id: 'f1', title: 'Roof', description: null, meta: [], status: 'OPEN', href: null, entityType: 'INSPECTION_FINDING', parentId: 'r1',
    actions: [action('finding-accept', 'Accept as work', 'Accept this inspection finding as work.', 'INSPECTION_FINDING_UPDATE'), action('finding-resolve', 'Mark resolved', 'Mark this inspection finding resolved.', 'INSPECTION_FINDING_UPDATE')] };
  const record = { private: false, id: 'f1', homeSystem: 'ROOF', location: 'North side', severity: 'MAJOR', conditionRating: null, status: 'OPEN', workDisposition: 'ACCEPTED', inspectorDescription: 'Shingles are missing.', inspectorRecommendation: 'Have a roofer look.', aiInterpretation: '', estimatedCostCentsLow: 80000, estimatedCostCentsHigh: 120000 };

  test('shows what the inspector wrote, and only what it still allows', async () => {
    mockFinding.mockResolvedValue({ finding: record });
    await show(list([finding], { id: 'inspection-findings', title: 'Open findings' }));
    await press(/^Roof/);
    await screen.findByText('Shingles are missing.');
    expect(screen.getByLabelText('Estimated cost: $800 to $1,200')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept as work' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark resolved' })).toBeTruthy();
  });

  test('anyone else sees what it is and what was decided, and that the rest is the owner’s', async () => {
    for (const held of [{ private: true, inspectorDescription: 'PRIVATE' }, { inspectorDescription: 'PRIVATE' }]) {
      mockFinding.mockResolvedValue({ finding: { ...record, private: undefined, ...held } });
      await show(list([finding], { id: 'inspection-findings', title: 'Open findings' }));
      await press(/^Roof/);
      await screen.findByText('The inspector’s note and cost estimates are only shown to the property owner.');
      expect(screen.getByLabelText('How serious: Major')).toBeTruthy();
      expect(screen.getByLabelText('Decision: Accepted')).toBeTruthy();
      expect(screen.queryByText(/PRIVATE|North side/)).toBeNull();
      expect(screen.queryByLabelText(/Estimated cost/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Mark resolved' })).toBeTruthy();
      await screen.unmount();
    }
  });

  test('the app says it is asking for Ask, where the words are the owner’s alone', async () => {
    const calls: string[] = [];
    const api = createEndpoints({ request: async (path: string) => { calls.push(path); return { status: 200, data: { findings: [record] } }; } });
    expect(await api.ask.inspectionFinding('p1', 'r1', 'f1', new AbortController().signal)).toEqual({ finding: record });
    expect(calls).toEqual(['/api/properties/p1/inspection-hub/reports/r1/findings?surface=ask']);
  });
});

describe('what is typed next', () => {
  const focus = { home: 'p1', executionId: 'e1', taskId: 't1', title: 'Order the survey' };
  test('"it" is the open task; anything else is asked as it is', () => {
    for (const [words, operationId] of [
      ['When is this due?', 'BUYER_PLAN_STATUS'], ['Why is this important?', 'BUYER_PLAN_STATUS'], ['Move it to Friday.', 'BUYER_TASK_UPDATE'], ['Assign it to my spouse.', 'BUYER_TASK_UPDATE'],
      ['Mark it complete.', 'BUYER_TASK_COMPLETE'], ['Can you please finish this task', 'BUYER_TASK_COMPLETE'], ['Change this task’s due date', 'BUYER_TASK_UPDATE'],
    ]) expect(taskFollowUp(words, focus)).toEqual({ message: words, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId, entityType: 'BUYER_TASK', entityId: 't1' } });
    for (const words of ['What is my closing date?', 'Show my documents', 'Is the roof covered?']) expect(taskFollowUp(words, focus)).toBeNull();
    expect(taskFollowUp('When is this due?', null)).toBeNull();
  });
  test('the message box says which task, and lets go of it', async () => {
    const onAboutClosed = jest.fn();
    await render(<Composer about="Order the survey" onAboutClosed={onAboutClosed} draft="" onDraft={jest.fn()} onSend={jest.fn()} attached={[]} onDetach={jest.fn()} />);
    expect(screen.getByText('About: Order the survey')).toBeTruthy();
    await press('Stop asking about Order the survey');
    expect(onAboutClosed).toHaveBeenCalled();
  });
});

describe('the deadline list', () => {
  const filters = (search = '') => [
    ...['All', 'Overdue'].map((scope, i) => ({ id: `urgency-${i}`, label: ['Any urgency', 'Overdue'][i], message: `Show all deadlines · urgency ${scope}${search}`, active: i === 1 })),
    { id: 'page-2', label: 'Show more', message: `Show all deadlines page 2 · urgency Overdue${search}`, active: false },
    { id: 'all', label: 'All', message: `Show all deadlines · urgency Overdue${search}`, active: true },
    { id: 'insurance', label: 'Insurance', message: `Only show Insurance deadlines · urgency Overdue${search}`, active: false },
  ];
  test('searches every deadline, keeping how the list is narrowed', async () => {
    const { onRefine } = await show(list([row()], { filters: filters() }));
    const box = screen.getByLabelText('Search all of Deadlines and blockers');
    await act(async () => { fireEvent.changeText(box, 'survey'); });
    await press('Search for “survey”');
    expect(onRefine).toHaveBeenCalledWith({ message: 'Show all deadlines · urgency Overdue · search survey', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1' } });
  });
  test('a search is cleared, phases are a menu, and the next page is at the end', async () => {
    const { onRefine } = await show(list([row()], { filters: filters(' · search survey') }));
    await press('Clear search for “survey”');
    expect(onRefine).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Show all deadlines · urgency Overdue' }));
    await press('Next page');
    expect(onRefine).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Show all deadlines page 2 · urgency Overdue · search survey' }));
    expect(screen.queryByRole('button', { name: 'Insurance' })).toBeNull();
    await press('All phases');
    await act(async () => { fireEvent.press(screen.getByRole('radio', { name: 'Insurance' })); });
    await waitFor(() => expect(onRefine).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Only show Insurance deadlines · urgency Overdue · search survey' })));
  });
});

test('the first 90 days: how long it has been theirs, and repairs the inspection left', async () => {
  const card = purchaseCard({ overview: null, recentOwner: { journey: { stage: 'MOVE_IN', ownershipStartedAt: '2026-12-20T00:00:00.000Z', daysSinceOwnershipStart: 12, progress: { resolved: 2, total: 8, percent: 25 } }, evidence: { openMaterialFindingCount: 3 } } });
  const onPrompt = jest.fn();
  await render(<PurchaseCard purchase={card} disabled={false} onPrompt={onPrompt} onAll={jest.fn()} />);
  expect(screen.getByText('Yours since Dec 20, 2026 · day 12 of 90')).toBeTruthy();
  await press('Repairs from your inspection');
  expect(onPrompt).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'INSPECTION_FINDINGS' }) }));
  expect(purchaseTools('owned').flatMap((g: { tools: Array<{ label: string }> }) => g.tools.map(t => t.label))).toEqual(['What’s left to do', 'Moving tasks', 'First 90 days’ costs', 'Repairs from your inspection', 'Purchase documents']);
});

test('the card of a new home says what closing left behind, and says nothing when it left nothing', async () => {
  const card = (openFromBeforeClosing?: number) => purchaseCard({ overview: null, recentOwner: { journey: { stage: 'FIRST_30_DAYS', openFromBeforeClosing, progress: { resolved: 1, total: 2, percent: 50 } } } });
  expect(card(0)).not.toHaveProperty('left');
  await render(<PurchaseCard purchase={card(2)} disabled={false} onPrompt={jest.fn()} onAll={jest.fn()} />);
  expect(screen.getByText('2 tasks from before closing still open')).toBeTruthy();
});
