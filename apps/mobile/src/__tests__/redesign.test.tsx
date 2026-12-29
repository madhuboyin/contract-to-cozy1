import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockHome = jest.fn();
const mockRecent = jest.fn();
const mockSearch = jest.fn();
jest.mock('../services', () => ({ api: { ask: {
  conciergeHome: (...args: unknown[]) => mockHome(...args), recentSessions: (...args: unknown[]) => mockRecent(...args), searchSessions: (...args: unknown[]) => mockSearch(...args),
} } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { FrontPorch } = require('../ask/FrontPorch');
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

  test('counts and starts with what needs attention now, leaving out what is settled', async () => {
    mockHome.mockResolvedValue({ priorityList: { state: 'AVAILABLE', truncated: false, items: [item('Old one', { completed: true }), item('Replace filter'), item('Service furnace'), item('Paint', { consumerPriority: 'OPTIONAL' })] } });
    const onPrompt = await porch();
    await waitFor(() => expect(screen.getByText('2 things need attention now')).toBeTruthy());
    await press('Start now');
    expect(onPrompt).toHaveBeenCalledWith('Help with Replace filter');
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
