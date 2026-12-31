import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockHome = jest.fn();
const mockRecent = jest.fn();
const mockSearch = jest.fn();
const mockRoom = jest.fn();
const mockStatus = jest.fn();
const mockWeek = jest.fn(async (..._args: unknown[]): Promise<unknown> => ({ lines: [], unread: [] }));
jest.mock('../services', () => ({ api: { ask: {
  roomTaskStatus: (...args: unknown[]) => mockStatus(...args),
  homeWeek: (...args: unknown[]) => mockWeek(...args),
  roomContents: (...args: unknown[]) => mockRoom(...args),
  conciergeHome: (...args: unknown[]) => mockHome(...args), recentSessions: (...args: unknown[]) => mockRecent(...args), searchSessions: (...args: unknown[]) => mockSearch(...args),
} } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
const { FrontPorch } = require('../ask/FrontPorch');
const { ApiError } = require('../api/errors');
const { SessionDrawer, groupSessions } = require('../ask/SessionDrawer');
/* eslint-enable @typescript-eslint/no-require-imports */

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const row = (label: string, style = 'SECONDARY') => ({ id: label, label, message: label + ' it', style, interactionType: 'MUTATE_RECORD', operationId: 'MAINTENANCE_UPDATE' });
const task = (id: string, title: string, actions = [row('Mark complete', 'PRIMARY'), row('Reschedule')]) =>
  ({ id, title, entityType: 'MAINTENANCE_TASK', status: 'Pending', meta: [], timingLabel: 'Was due Aug 26', tone: 'CRITICAL', actions });
const blockProps = { executionId: 'e1', pendingUnsupported: false };

describe('a list', () => {
  test('several actions open from the row, in a sheet, and send the row they belong to', async () => {
    const onAsk = jest.fn();
    await render(<BlockView {...blockProps} onAsk={onAsk} block={{ type: 'GROUPED_LIST', id: 'g', title: 'Tasks', actions: [], filters: [],
      sections: [{ id: 's', title: 'Open', count: 1, items: [task('t1', 'Clean the gutters')] }] }} />);
    expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull();
    await press(/Clean the gutters/);
    await press('Reschedule');
    await waitFor(() => expect(onAsk).toHaveBeenCalledTimes(1));
    expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Reschedule it', launchContext: expect.objectContaining({ entityId: 't1', sourceExecutionId: 'e1' }) }));
  });

  test('the first overdue task is lifted out once, and every other row can still be reached', async () => {
    const items = Array.from({ length: 8 }, (_, i) => task('t' + i, 'Task ' + i));
    await render(<BlockView {...blockProps} onAsk={jest.fn()} block={{ type: 'GROUPED_LIST', id: 'maintenance-groups', title: 'Maintenance record', actions: [], filters: [],
      sections: [{ id: 'overdue', title: 'Overdue', count: 8, items }] }} />);
    expect(screen.getAllByText('Task 0')).toHaveLength(1);
    expect(screen.getByText('Overdue (8)')).toBeTruthy();
    await press('Show 2 more');
    for (let i = 0; i < 8; i++) expect(screen.getByText('Task ' + i)).toBeTruthy();
  });

  test('its filters ask the server; the one in use, or a busy answer, does nothing', async () => {
    const onAsk = jest.fn();
    const block = { type: 'GROUPED_LIST', id: 'g', title: 'Tasks', actions: [], sections: [],
      filters: [{ id: 'all', label: 'All open', message: 'Show all', active: true }, { id: 'overdue', label: 'Overdue', message: 'Only show overdue tasks', active: false }] };
    const view = await render(<BlockView {...blockProps} onAsk={onAsk} block={block} />);
    await press('All open');
    expect(onAsk).not.toHaveBeenCalled();
    await press('Overdue');
    expect(onAsk).toHaveBeenCalledWith({ message: 'Only show overdue tasks', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1' } });
    await view.rerender(<BlockView {...blockProps} busy onAsk={onAsk} block={block} />);
    await press('Overdue');
    expect(onAsk).toHaveBeenCalledTimes(1);
  });

  test('rooms are tiles; one with nothing to do is not a button', async () => {
    const room = (id: string, title: string, actions: unknown[]) => ({ id, title, entityType: 'INVENTORY_ROOM', meta: ['kitchen'], countLabel: '4 items', actions });
    const onAsk = jest.fn();
    await render(<BlockView {...blockProps} onAsk={onAsk} block={{ type: 'GROUPED_LIST', id: 'property-rooms', title: 'Rooms', actions: [], filters: [], presentation: { pattern: 'ROOM_MAP', focused: true },
      sections: [{ id: 'rooms', title: 'Rooms', count: 2, items: [room('r1', 'Kitchen', [row('Add an item')]), room('r2', 'Attic', [])] }] }} />);
    expect(screen.queryByRole('button', { name: 'Attic, 4 items' })).toBeNull();
    await press('Kitchen, 4 items');
    await press('Add an item');
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityId: 'r1', entityType: 'INVENTORY_ROOM' }) })));
  });
});

describe('the home screen', () => {
  const item = (title: string, over = {}) => ({ homeActionId: title, title, askQuestion: `Help with ${title}`, consumerPriority: 'DO_NOW', suppressed: false, completed: false, unavailable: false, stale: false, ...over });
  const porch = async () => {
    const onPrompt = jest.fn();
    await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={onPrompt} />
    </QueryClientProvider>);
    return onPrompt;
  };

  test('a home that was just added is invited to be set up; a seasonal checklist waits, a safety problem does not', async () => {
    const record = (value: string) => [{ id: 'HOME_RECORD', label: 'My Home Record', order: 3, starters: [], indicator: { label: 'complete', value, sourceVersion: 'v', freshness: 'CURRENT' } }];
    const draw = async (value: string, items: unknown[]) => {
      mockHome.mockResolvedValue({ priorityList: { state: 'AVAILABLE', truncated: false, attentionCounts: { now: items.length, soon: 0 }, items }, discoveryTopics: record(value) });
      const onPrompt = jest.fn(); const later = jest.fn();
      const view = await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={onPrompt} onSetupLater={later} />
      </QueryClientProvider>);
      return { onPrompt, later, view };
    };
    const first = await draw('12%', [item('Complete your winter checklist')]);
    await waitFor(() => expect(screen.getByText('Carry on setting up your home')).toBeTruthy());
    expect(screen.queryByText('Complete your winter checklist')).toBeNull();
    await press('Continue setup');
    expect(first.onPrompt).toHaveBeenCalledWith({ message: 'Fill in the missing core property details.', launchContext: { surface: 'MOBILE_ASK', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE' } });
    await press('I’ll do this later');
    expect(first.later).toHaveBeenCalled();
    await first.view.unmount();
    const second = await draw('0%', [item('Complete your winter checklist'), item('Replace recalled smoke alarm')]);
    await waitFor(() => expect(screen.getByText('Welcome! Let’s set up your home')).toBeTruthy());
    expect(screen.getByText('Replace recalled smoke alarm')).toBeTruthy();
    await second.view.unmount();
    await draw('96%', [item('Complete your winter checklist')]);
    await waitFor(() => expect(screen.getByText('Complete your winter checklist')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Start setup' })).toBeNull();
  });

  test('says when its cards have moved up under the round buttons, and starts over each time it opens', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] } });
    const onUnder = jest.fn();
    await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 60, bottom: 0 }} onHome={jest.fn()} onPrompt={jest.fn()} onUnder={onUnder} />
    </QueryClientProvider>);
    expect(onUnder.mock.calls).toEqual([[false]]);
    const scroll = (y: number) => fireEvent.scroll(screen.getByTestId('home-page'), { nativeEvent: { contentOffset: { y } } });
    await scroll(40);
    expect(onUnder).toHaveBeenLastCalledWith(false);
    await scroll(400);
    expect(onUnder).toHaveBeenLastCalledWith(true);
  });

  test('counts and starts with what needs attention now, leaving out what is settled', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'AVAILABLE', truncated: false, items: [item('Old one', { completed: true }), item('Replace filter'), item('Service furnace'), item('Paint', { consumerPriority: 'OPTIONAL' })] } });
    const onPrompt = await porch();
    await waitFor(() => expect(screen.getByText('2 things need attention now')).toBeTruthy());
    await press('See what to do');
    // The words alone were refused on the phone (2026-12-29): the server needs to know which action they are about.
    expect(onPrompt).toHaveBeenCalledWith({ message: 'Help with Replace filter', launchContext: expect.objectContaining({ entityType: 'HOME_ACTION', entityId: 'Replace filter', actionId: 'Replace filter', operationId: 'HOME_ACTIONS' }) });
    await press('All home actions');
    expect(onPrompt).toHaveBeenLastCalledWith({ message: 'What needs my attention around the home?', launchContext: expect.objectContaining({ operationId: 'HOME_ACTIONS' }) });
  });

  test('the named priority uses the exact action, reason and recorded deadline', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'AVAILABLE', items: [
      item('Filter due', { homeActionId: 'action1', subject: { kind: 'INVENTORY_ITEM', label: 'Furnace' },
        comparativeReasonCodes: ['HIGHER_URGENCY'], deadlineAt: '2027-03-07T00:00:00Z' }),
      item('Inspect fence'),
    ] } });
    const ask = await porch();
    await screen.findByText('This needs attention sooner.');
    expect(screen.getByText('Due Mar 7, 2027')).toBeTruthy();
    await press('Review Furnace');
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityId: 'action1' }) }));
  });

  test('home shortcuts use the current ownership stage and read-only operations', async () => {
    mockHome.mockResolvedValue({ journeyContext: { state: 'AVAILABLE', ownershipState: 'PREPARING_TRANSFER' }, priorityList: { state: 'NO_ACTION', items: [] } });
    const ask = await porch();
    await screen.findByText('Prepare for handover');
    for (const [label, operationId] of [['Selling checklist', 'SELLER_PREP_CHECKLIST'], ['Property briefs', 'PROPERTY_BRIEFS_LIST']]) {
      await press(label);
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ launchContext: { surface: 'MOBILE_ASK', operationId } }));
    }
    expect(screen.queryByText('Plan upkeep')).toBeNull();
  });

  test('the button names the step when the server calls it a review, and nothing that sounds like doing it', async () => {
    for (const [label, shown] of [['Review recall', 'Review recall'], ['Confirm HVAC details', 'See what to do'], ['View official alert', 'See what to do']]) {
      mockHome.mockResolvedValue({ priorityList: { state: 'AVAILABLE', truncated: false, items: [item('One', { cta: { label, href: '/x' } })] } });
      await porch();
      await waitFor(() => expect(screen.getByRole('button', { name: shown })).toBeTruthy());
      await screen.unmount();
    }
  });

  test('the week shows under what needs attention, and each line asks for its own list', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] } });
    mockWeek.mockResolvedValueOnce({ lines: [{ kind: 'DUE', title: '2 tasks due in the next 7 days', detail: 'Filter, Smoke alarms', ask: { message: 'What maintenance is due in the next 7 days?', operationId: 'MAINTENANCE_STATUS' } }], unread: ['warranties'] });
    const onPrompt = await porch();
    await waitFor(() => expect(screen.getByText('This week')).toBeTruthy());
    expect(screen.getByText('We couldn’t check warranties just now.')).toBeTruthy();
    await press('2 tasks due in the next 7 days. Filter, Smoke alarms');
    expect(onPrompt).toHaveBeenCalledWith({ message: 'What maintenance is due in the next 7 days?', launchContext: { surface: 'MOBILE_ASK', operationId: 'MAINTENANCE_STATUS' } });
  });

  test('no card when there is nothing to report or the server does not have it yet; a failure says so', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] } });
    for (const [week, said] of [[async () => ({ lines: [], unread: [] }), false], [async () => { throw new ApiError('Not found', 404); }, false], [async () => { throw new Error('down'); }, true]] as const) {
      mockWeek.mockImplementationOnce(week);
      await porch();
      await waitFor(() => expect(screen.getByRole('button', { name: 'More questions' })).toBeTruthy());
      expect(!!screen.queryByText('This week')).toBe(said);
      expect(!!screen.queryByText(/couldn’t check what’s coming up/)).toBe(said);
      await screen.unmount();
    }
  });

  test('two questions are on the screen and the rest are one press away', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] }, suggestedQuestions: ['A?', 'B?', 'C?', 'D?'] });
    await porch();
    await waitFor(() => expect(screen.getByRole('button', { name: 'B?' })).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'C?' })).toBeNull();
    await press('More questions');
    expect(screen.getByRole('button', { name: 'D?' })).toBeTruthy();
    await press('Fewer questions');
    expect(screen.queryByRole('button', { name: 'C?' })).toBeNull();
  });

  test('a suggested question goes with what it is about', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] }, suggestedQuestions: ['Show my rooms'],
      featuredPrompts: [{ id: 'f', question: 'Should I replace the washer?', operationId: 'REPAIR_REPLACE_DECISION', context: { entityType: 'INVENTORY_ITEM', entityId: 'w1' } }] });
    const onPrompt = await porch();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Should I replace the washer?' })).toBeTruthy());
    await press('Should I replace the washer?');
    expect(onPrompt).toHaveBeenCalledWith({ message: 'Should I replace the washer?', launchContext: { surface: 'MOBILE_ASK', entityType: 'INVENTORY_ITEM', entityId: 'w1', operationId: 'REPAIR_REPLACE_DECISION' } });
  });

  test('never reads as all clear when it could not check', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'UNAVAILABLE', truncated: false, items: [] } });
    await porch();
    await waitFor(() => expect(screen.getByText('We couldn’t check what needs attention.')).toBeTruthy());
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull();
    mockHome.mockResolvedValue({ priorityList: { state: 'NO_ACTION', truncated: false, items: [] } });
    await press('Try again');
    await waitFor(() => expect(screen.getByText('Nothing needs attention right now.')).toBeTruthy());
  });

  test('a failed load says so and can be tried again', async () => {
    mockHome.mockRejectedValue(new Error('down'));
    await porch();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy());
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull();
  });
});

describe('filters of the maintenance list', () => {
  const task = (title: string) => ({ id: title, title, description: null, status: 'PENDING', meta: [], href: null, entityType: 'MAINTENANCE_TASK', actions: [{ id: 'complete', label: 'Complete', message: 'Complete', interactionType: 'MUTATE_RECORD', operationId: 'X' }, { id: 'r', label: 'Reschedule', message: 'r', interactionType: 'MUTATE_RECORD', operationId: 'Y' }] });
  const chip = (id: string, label: string, active = false) => ({ id, label, message: `ask ${id}`, active });
  const sections = [{ id: 'overdue', title: 'Overdue', count: 2, items: [task('Gutters'), task('Smoke alarms')] }, { id: 'due-soon', title: 'Due in the next 30 days', count: 60, items: [task('Furnace filter')] }, { id: 'later', title: 'Later', count: 1, items: [task('Deck')] }];
  const show = async (over: object = {}) => {
    const onAsk = jest.fn();
    await render(<BlockView {...blockProps} onAsk={onAsk} block={{ type: 'GROUPED_LIST', id: 'maintenance-groups', title: 'Maintenance record', actions: [], sections, filters: [chip('all', 'All open', true), chip('overdue', 'Overdue'), chip('due-soon', 'Due soon'), chip('urgent', 'Urgent')], ...over }} />);
    return onAsk;
  };

  test('Overdue and Due soon answer on the screen, with their full counts, and say the next question is not narrowed', async () => {
    const onAsk = await show();
    await press('Due soon, 60');
    expect(screen.getByText('Furnace filter')).toBeTruthy();
    expect(screen.queryByText('Deck')).toBeNull();
    expect(screen.queryByText('Gutters')).toBeNull();
    expect(screen.getByText('59 more not shown here')).toBeTruthy();
    expect(screen.getByText('Showing the first 1 of 60. Your next question still covers the full list.')).toBeTruthy();
    await press('Overdue, 2');
    expect(screen.getByText('Gutters')).toBeTruthy();
    expect(screen.getByText('Smoke alarms')).toBeTruthy();
    expect(screen.queryByText('Furnace filter')).toBeNull();
    await press('All open, 63');
    expect(screen.getByText('Deck')).toBeTruthy();
    expect(onAsk).not.toHaveBeenCalled();
  });

  test('the rest of a long section can be asked for, when the server can send it', async () => {
    const paged = [{ ...sections[1], offset: 0, count: 3 }];
    const collection = { sourceTotal: 3, fetchedCount: 3, deliveredCount: 1, deliveryTruncated: true, nextPageAvailable: true };
    const onAsk = await show({ sections: paged, collection });
    await press('Show the next 1');
    expect(onAsk).toHaveBeenCalledWith({ message: 'Show next results', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'MAINTENANCE_STATUS', entityType: 'ASK_COLLECTION_SECTION', entityId: 'due-soon', actionId: 'NEXT_PAGE' } });
    await screen.unmount();
    // The next page repeats the other sections; only the one that moved on is shown, and its filters go back to the server.
    const again = await show({ sections: [sections[0], { ...paged[0], offset: 1 }], collection });
    expect(screen.queryByText('Gutters')).toBeNull();
    expect(screen.getByText('2 to 2 of 3')).toBeTruthy();
    await press('Overdue');
    expect(again).toHaveBeenCalledWith(expect.objectContaining({ message: 'ask overdue' }));
  });

  test('a filter with nothing in it says so', async () => {
    await show({ sections: sections.slice(1) });
    await press('Overdue, 0');
    expect(screen.getByText('Nothing in this list is overdue. Your next question still covers the full list.')).toBeTruthy();
  });

  test('anything the screen does not hold is asked of the server', async () => {
    const onAsk = await show();
    await press('Urgent');
    expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'ask urgent' }));
    await screen.unmount();
    const narrowed = await show({ sections: [sections[0]], filters: [chip('all', 'All open'), chip('overdue', 'Overdue', true), chip('due-soon', 'Due soon')] });
    await press('Due soon');
    expect(narrowed).toHaveBeenCalledWith(expect.objectContaining({ message: 'ask due-soon' }));
    await screen.unmount();
    const dated = await show({ sections: [{ ...sections[1], id: 'due', title: 'Due this month' }] });
    await press('Overdue');
    expect(dated).toHaveBeenCalledWith(expect.objectContaining({ message: 'ask overdue' }));
  });
});

describe('the one thing to continue', () => {
  const moment = { kind: 'PROJECT', id: 'pr1', title: 'Kitchen remodel', stage: 'IN_PROGRESS', context: null, blocker: null, nextMilestone: 'Cabinets delivered', href: '/dashboard/x' };
  const decision = { decisionThreadId: 'd1', title: 'Repair or replace the furnace' };
  const calm = { priorityList: { state: 'NO_ACTION', truncated: false, items: [] } };
  const urgent = { priorityList: { state: 'AVAILABLE', truncated: false, items: [{ homeActionId: 'a1', title: 'Fix the leak', askQuestion: 'Help', consumerPriority: 'DO_NOW' }] } };
  const label = (stage: string, name: string | null) => ({ id: stage + name, stage, photo: null, roomId: null, edits: {}, message: null, canResend: false, final: false, view: { recordId: 'r', labelDraft: { status: 'DRAFT', name, fields: [] } } });
  const show = async (home: object, items: object[] = [], checked = true) => {
    mockHome.mockResolvedValue(home);
    const onPrompt = jest.fn(); const onLabels = jest.fn();
    await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={onPrompt} labels={{ items, checked }} onLabels={onLabels} />
    </QueryClientProvider>);
    return { onPrompt, onLabels };
  };
  const cards = () => screen.getAllByRole('button').map(b => b.props.accessibilityLabel as string);
  const continues = () => cards().filter(l => l.startsWith('Continue: '));

  test('scanned labels come before a project, and open the scan', async () => {
    const { onLabels, onPrompt } = await show({ ...calm, homeContinuity: { activeMajorMoment: moment } }, [label('added', 'Fridge'), label('ready', 'Rheem XE50'), label('ready', 'Bosch')]);
    await waitFor(() => expect(continues()).toEqual(['Continue: 2 labels ready to check. Rheem XE50 and 1 more']));
    await press('Continue: 2 labels ready to check. Rheem XE50 and 1 more');
    expect(onLabels).toHaveBeenCalledTimes(1);
    expect(onPrompt).not.toHaveBeenCalled();
  });

  test('a project is asked about by its id, never by its page', async () => {
    const { onPrompt } = await show({ ...calm, homeContinuity: { activeMajorMoment: moment }, decisions: { state: 'AVAILABLE', items: [decision] } });
    await waitFor(() => expect(continues()).toEqual(['Continue: Kitchen remodel. Next: Cabinets delivered']));
    await press('Continue: Kitchen remodel. Next: Cabinets delivered');
    expect(onPrompt).toHaveBeenCalledWith({ message: 'Review this tracked project.', launchContext: { surface: 'MOBILE_ASK', operationId: 'PROJECT_TRACKER_PROJECTS', entityType: 'PROJECT_RECORD', entityId: 'pr1' } });
  });

  test('a journey says what holds it up; one with no next step says nothing more', async () => {
    await show({ ...calm, homeContinuity: { activeMajorMoment: { ...moment, kind: 'GUIDANCE_JOURNEY', blocker: 'Waiting for a quote' } } });
    await waitFor(() => expect(continues()).toEqual(['Continue: Kitchen remodel. Held up: Waiting for a quote']));
    await screen.unmount();
    await show({ ...calm, homeContinuity: { activeMajorMoment: { ...moment, nextMilestone: 'Review project status' } } });
    await waitFor(() => expect(continues()).toEqual(['Continue: Kitchen remodel']));
  });

  test('an open decision is offered once, not also as a question', async () => {
    const question = 'Help me continue this decision: Repair or replace the furnace';
    const { onPrompt } = await show({ ...calm, decisions: { state: 'AVAILABLE', items: [decision] }, suggestedQuestions: ['Show my rooms'],
      featuredPrompts: [{ id: 'f', question, context: { entityType: 'DECISION_THREAD', entityId: 'd1' } }] });
    await waitFor(() => expect(continues()).toHaveLength(1));
    expect(screen.queryByRole('button', { name: question })).toBeNull();
    await press(continues()[0]);
    expect(onPrompt).toHaveBeenCalledWith({ message: question, launchContext: { surface: 'MOBILE_ASK', entityType: 'DECISION_THREAD', entityId: 'd1' } });
  });

  test('it follows what is urgent and leads when nothing is', async () => {
    const data = { homeContinuity: { activeMajorMoment: moment }, suggestedQuestions: ['Show my rooms'] };
    await show({ ...urgent, ...data });
    await waitFor(() => expect(continues()).toHaveLength(1));
    expect(cards().indexOf('See what to do')).toBeLessThan(cards().indexOf(continues()[0]));
    await screen.unmount();
    await show({ priorityList: { ...urgent.priorityList, items: [{ ...urgent.priorityList.items[0], consumerPriority: 'PLAN_SOON' }] }, ...data });
    await waitFor(() => expect(continues()).toHaveLength(1));
    expect(cards().indexOf('See what to do')).toBeGreaterThan(cards().indexOf(continues()[0]));
  });

  test('nothing is offered when there is nothing to continue or it could not be checked, and the cards wait for both', async () => {
    await show({ ...calm, homeContinuity: { state: 'UNAVAILABLE', activeMajorMoment: null }, decisions: { state: 'UNAVAILABLE', items: [decision] } });
    await waitFor(() => expect(screen.getByText('Nothing needs attention right now.')).toBeTruthy());
    expect(continues()).toEqual([]);
    await screen.unmount();
    await show({ ...calm, homeContinuity: { activeMajorMoment: moment } }, [], false);
    await waitFor(() => expect(mockHome).toHaveBeenCalled());
    expect(screen.queryByText('Nothing needs attention right now.')).toBeNull();
    expect(continues()).toEqual([]);
  });
});

describe('conversations', () => {
  const session = (id: string, lastActiveAt: Date, pinned = false) => ({ sessionId: id, title: id, pinned, lastActiveAt: lastActiveAt.toISOString(), executionCount: 1 });

  test('are grouped by day, pinned first', () => {
    const now = new Date(2026, 11, 29, 9);
    const groups = groupSessions([session('p', new Date(2026, 10, 1), true), session('t', new Date(2026, 11, 29, 1)), session('y', new Date(2026, 11, 28, 23)), session('e', new Date(2026, 11, 20))], now);
    expect(groups.map((g: { title: string; data: Array<{ sessionId: string }> }) => [g.title, g.data.map(s => s.sessionId)])).toEqual([['Pinned', ['p']], ['Today', ['t']], ['Yesterday', ['y']], ['Earlier', ['e']]]);
  });

  test('search asks the server for this home and replaces the list', async () => {
    mockRecent.mockResolvedValue({ items: [session('Roof', new Date())], nextCursor: null });
    mockSearch.mockResolvedValue({ items: [session('Boiler', new Date())], nextCursor: null });
    await render(<SessionDrawer visible propertyId="p1" activeSessionId="x" onClose={jest.fn()} onOpen={jest.fn()} onNew={jest.fn()} onActiveRemoved={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Roof')).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText('Search conversations'), ' boil ');
    await waitFor(() => expect(screen.getByText('Boiler')).toBeTruthy());
    expect(mockSearch).toHaveBeenCalledWith('p1', 'boil', undefined);
    expect(screen.queryByText('Roof')).toBeNull();
  });
});

describe('a room', () => {
  const room = { id: 'r1', title: 'Kitchen', entityType: 'INVENTORY_ROOM', status: null, meta: ['kitchen', '2 items'], countLabel: '2 items', actions: [] };
  const show = (item: object = room, onAsk = jest.fn()) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <UploadHomeContext.Provider value="p1">
      <BlockView {...blockProps} onAsk={onAsk} block={{ type: 'GROUPED_LIST', id: 'property-rooms', title: 'Rooms', actions: [], filters: [], presentation: { pattern: 'ROOM_MAP' },
        sections: [{ id: 'rooms', title: 'Rooms', count: 1, items: [item] }] }} />
    </UploadHomeContext.Provider></QueryClientProvider>);
  beforeEach(() => { mockRoom.mockReset(); mockStatus.mockReset().mockResolvedValue({ rooms: [] }); });
  const state = (over: object) => ({ rooms: [{ roomId: 'r1', overdue: 0, dueSoon: 0, noDate: 0, later: 0, tasks: [], ...over }] });

  test('says what is due in it, and leads to the list where that can be done', async () => {
    mockRoom.mockResolvedValue({ stats: { itemCount: 0 }, itemsTruncated: false, items: [] });
    mockStatus.mockResolvedValue(state({ overdue: 1, dueSoon: 2, tasks: [{ id: 't1', title: 'Clean the range hood', state: 'OVERDUE', timing: 'Was due Dec 1, 2026' }] }));
    const onAsk = jest.fn();
    await show(room, onAsk);
    await waitFor(() => expect(screen.getByText('1 overdue\n2 due soon')).toBeTruthy());
    await press('Kitchen, 2 items, 1 overdue, 2 due soon');
    expect(screen.getByText('Clean the range hood')).toBeTruthy();
    expect(screen.getByText('Was due Dec 1, 2026')).toBeTruthy();
    await press('Open maintenance list');
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Show all open maintenance tasks' })));
  });

  test('work that is in no room has its own place beside the rooms, never one that reads as all clear', async () => {
    mockStatus.mockResolvedValue({ rooms: [], wholeHome: { overdue: 2, dueSoon: 0, noDate: 0, later: 1, tasks: [{ id: 't', title: 'Clean the gutters', state: 'OVERDUE', timing: 'Was due Nov 1, 2026' }] } });
    const onAsk = jest.fn();
    const view = await show(room, onAsk);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whole home, tasks not in any room, 2 overdue' })).toBeTruthy());
    await press('Whole home, tasks not in any room, 2 overdue');
    expect(screen.getByText('Clean the gutters')).toBeTruthy();
    await press('Open maintenance list');
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Show all open maintenance tasks' })));
    await view.unmount();
    // None, an older server, or a failed read: no tile at all.
    for (const answer of [Promise.resolve({ rooms: [], wholeHome: null }), Promise.resolve({ rooms: [] }), Promise.reject(new Error('x'))]) {
      mockStatus.mockReset().mockReturnValue(answer);
      const next = await show();
      await waitFor(() => expect(screen.queryByLabelText('Checking tasks for the whole home')).toBeNull());
      expect(screen.queryByText('Whole home')).toBeNull();
      await next.unmount();
    }
  });

  test('never reads as all clear when nothing is linked to it or its tasks could not be read', async () => {
    const view = await show();
    await waitFor(() => expect(mockStatus).toHaveBeenCalled());
    expect(screen.queryByText(/due/)).toBeNull();
    await view.unmount();
    mockStatus.mockRejectedValue(new Error('old server'));
    await show();
    await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Kitchen, 2 items' })).toBeTruthy();
    expect(screen.queryByText(/due/)).toBeNull();
  });

  test('says nothing is due soon only when a later task is recorded', async () => {
    mockStatus.mockResolvedValue(state({ later: 1 }));
    await show();
    await waitFor(() => expect(screen.getByText('Nothing due soon')).toBeTruthy());
  });

  test('opens to what is in it, even for someone who can only look, and says its name once', async () => {
    mockRoom.mockResolvedValueOnce({ stats: { itemCount: 2 }, itemsTruncated: false, items: [{ id: 'i1', name: 'Refrigerator', category: 'APPLIANCE', condition: 'GOOD' }, { id: 'i2', name: 'Oven', category: 'APPLIANCE', condition: 'UNKNOWN' }] });
    await show();
    expect(mockRoom).not.toHaveBeenCalled();
    await press('Kitchen, 2 items');
    await waitFor(() => expect(screen.getByText('Refrigerator')).toBeTruthy());
    expect(screen.getByText('Appliance · Good')).toBeTruthy();
    expect(screen.getByText('Appliance')).toBeTruthy();
    expect(screen.queryByText(/kitchen ·/)).toBeNull();
    expect(mockRoom).toHaveBeenCalledWith('p1', 'r1', expect.anything());
  });

  test('says when its items could not be loaded, and tries again', async () => {
    mockRoom.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ stats: { itemCount: 1 }, itemsTruncated: false, items: [{ id: 'i1', name: 'Oven', category: 'APPLIANCE', condition: null }] });
    await show();
    await press('Kitchen, 2 items');
    await waitFor(() => expect(screen.getByText('We couldn’t load what’s in this room.')).toBeTruthy());
    await press('Try again');
    await waitFor(() => expect(screen.getByText('Oven')).toBeTruthy());
  });
});

test('history reopens on the whole list, not the last search', async () => {
  mockRecent.mockResolvedValue({ items: [], nextCursor: null });
  mockSearch.mockResolvedValue({ items: [], nextCursor: null });
  const drawer = (visible: boolean) => <SessionDrawer visible={visible} propertyId="p1" activeSessionId="s" onClose={jest.fn()} onOpen={jest.fn()} onNew={jest.fn()} onActiveRemoved={jest.fn()} />;
  const view = await render(drawer(true));
  await fireEvent.changeText(screen.getByLabelText('Search conversations'), 'washer');
  await waitFor(() => expect(mockSearch).toHaveBeenCalled());
  await view.rerender(drawer(false));
  mockSearch.mockClear(); mockRecent.mockClear();
  await view.rerender(drawer(true));
  await waitFor(() => expect(mockRecent).toHaveBeenCalled());
  expect(mockSearch).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Search conversations').props.value).toBe('');
});
