import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../api/errors';

const mockTaskItem = jest.fn();
const mockCard = jest.fn();
const mockRoom = jest.fn();
const mockHistory = jest.fn();
jest.mock('../services', () => ({ api: { ask: {
  taskItem: (...args: unknown[]) => mockTaskItem(...args),
  itemCard: (...args: unknown[]) => mockCard(...args), itemHistory: (...args: unknown[]) => mockHistory(...args), roomContents: (...args: unknown[]) => mockRoom(...args),
  roomTaskStatus: async () => ({ rooms: [], wholeHome: null }),
} } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
/* eslint-enable @typescript-eslint/no-require-imports */

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const ask = (label: string, message: string, operationId: string) => ({ label, message, operationId, entityType: 'INVENTORY_ITEM', entityId: 'i1' });
const EDIT = ask('Edit details', 'Edit this inventory item.', 'INVENTORY_ITEM_CORRECT');
const empty = {
  id: 'i1', name: 'Dishwasher', about: ['Appliance', 'Kitchen'], facts: [], missing: [], life: null, recalls: [], warranties: [], coverNotNeeded: false,
  tasks: { overdue: 0, dueSoon: 0, noDate: 0, later: 0, tasks: [], all: [] }, history: { items: [], more: 0 }, documents: [], advice: null,
  asks: { recall: null, warranty: null, repairOrReplace: null, edit: null, documents: null },
};
const openTask = (n: number, state: string, timing: string) => ({ id: 't' + n, title: 'Task ' + n, state, timing, asks: [{ label: 'Complete', message: 'Complete this maintenance task.', operationId: 'MAINTENANCE_TASK_COMPLETE', entityType: 'MAINTENANCE_TASK', entityId: 't' + n }] });
const entry = (n: number, over = {}) => ({ id: 'h' + n, title: 'Service ' + n, date: 'Jan 2026', repair: false, note: null, cost: null, documents: [], ...over });
const button = (id: string, label: string, message: string) => ({ id, label, message, style: 'SECONDARY', interactionType: 'MUTATE_RECORD', operationId: 'INVENTORY_ITEM_CORRECT' });
const list = (over = {}) => ({ type: 'GROUPED_LIST', id: 'inventory-results', title: 'Inventory', actions: [{ id: 'add-inventory-item', label: 'Add an item', message: 'Add an item to my home inventory.', style: 'PRIMARY', interactionType: 'START_WORKFLOW', operationId: 'INVENTORY_ITEM_CREATE' }], filters: [], sections: [{ id: 's', title: 'Items', count: 1, items: [
  { id: 'i1', title: 'Dishwasher', entityType: 'INVENTORY_ITEM', description: null, status: null, meta: ['Kitchen', 'Appliance', '2 documents', 'Not verified'], ...over }] }] });
const show = async (block: unknown, onAsk = jest.fn(), home: string | null = 'home1') => {
  await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><UploadHomeContext.Provider value={home}>
    <BlockView executionId="e1" pendingUnsupported={false} onAsk={onAsk} block={block} />
  </UploadHomeContext.Provider></QueryClientProvider>);
  return onAsk;
};

beforeEach(() => { mockCard.mockReset(); mockRoom.mockReset(); mockHistory.mockReset(); });

describe('an item of the home', () => {
  test('its card is read when it is opened, and gathers what the record knows', async () => {
    mockCard.mockResolvedValue({ ...empty,
      life: { text: 'About 9 years old. This kind usually lasts about 10 years.', past: false, share: 0.9 },
      facts: [{ label: 'Brand', value: 'Bosch' }], missing: ['Model', 'Serial number'],
      recalls: [{ id: 'r', title: 'Cord can overheat', hazard: 'Fire', confirmed: false }],
      warranties: [{ id: 'w', name: 'Bosch warranty', status: 'EXPIRED', timing: 'Ended Mar 4, 2019' }],
      tasks: { overdue: 1, dueSoon: 0, noDate: 0, later: 5, tasks: [], all: [openTask(0, 'OVERDUE', 'Was due Dec 1, 2026'), ...[1, 2, 3, 4, 5].map(n => openTask(n, 'LATER', 'Due Jun 1, 2027'))] },
      history: { items: Array.from({ length: 7 }, (_, n) => entry(n, n ? {} : { title: 'Pump replaced', repair: true, date: 'Aug 2025', cost: '$240' })), more: 0 },
      advice: { verdict: 'Plan to replace it soon', summary: null, asOf: 'Dec 3, 2026' } });
    await show(list());
    expect(mockCard).not.toHaveBeenCalled();
    await press(/^Dishwasher/);
    await screen.findByText('This may be part of a recall');
    expect(mockCard).toHaveBeenCalledWith('home1', 'i1', expect.anything());
    for (const text of [/About 9 years old/, 'Ended Mar 4, 2019', 'Task 0', 'Was due Dec 1, 2026', 'Show all 6 tasks', 'Repair · Aug 2025 · $240', 'Show all 7 entries', 'Plan to replace it soon', 'Worked out Dec 3, 2026', 'Bosch', 'Not recorded yet: Model, serial number.']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.queryByText('Covered')).toBeNull();
  });

  test('every task and every past entry can be reached in place; a task can be acted on, an entry shows its note and invoice', async () => {
    mockCard.mockResolvedValue({ ...empty,
      tasks: { ...empty.tasks, all: Array.from({ length: 6 }, (_, n) => openTask(n, 'LATER', 'Due Jun 1, 2027')) },
      history: { items: [...Array.from({ length: 6 }, (_, n) => entry(n)), entry(6, { title: 'Pump replaced', note: 'New drain pump fitted.', documents: [{ kind: 'record', id: 'd1', title: 'invoice_pump.pdf' }] })], more: 0 } });
    const onAsk = await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('Show all 6 tasks');
    expect(screen.queryByText('Task 5')).toBeNull();
    await press('Show all 7 entries');
    await press(/^Pump replaced/);
    expect(screen.getByText('New drain pump fitted.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'invoice_pump.pdf' })).toBeTruthy();
    await press('Show all 6 tasks');
    await press(/^Task 5/);
    await press('Complete');
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith({ message: 'Complete this maintenance task.', launchContext: expect.objectContaining({ operationId: 'MAINTENANCE_TASK_COMPLETE', entityType: 'MAINTENANCE_TASK', entityId: 't5' }) }));
  });

  test('a very long history goes on to its first entry, a page at a time; a page that fails can be tried again and nothing is lost', async () => {
    mockCard.mockResolvedValue({ ...empty, history: { items: Array.from({ length: 6 }, (_, n) => entry(n)), more: 2, next: '170_h5' } });
    mockHistory.mockRejectedValueOnce(new ApiError('x', 500)).mockResolvedValueOnce({ items: [entry(6)], more: 1, next: '160_h6' }).mockResolvedValueOnce({ items: [entry(7)], more: 0, next: null });
    await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('Show the latest 6 entries');
    expect(screen.queryByText('And 2 earlier.')).toBeNull();
    await press('Show the latest 6 entries');
    expect(screen.getByText('And 2 earlier.')).toBeTruthy();
    await press('Show earlier entries');
    await screen.findByText('We couldn’t read the earlier entries.');
    expect(screen.getByText('Service 5')).toBeTruthy();
    await press('Try again');
    await screen.findByText('Service 6');
    expect(mockHistory).toHaveBeenLastCalledWith('home1', 'i1', '170_h5');
    await press('Show earlier entries');
    await screen.findByText('Service 7');
    expect(mockHistory).toHaveBeenLastCalledWith('home1', 'i1', '160_h6');
    expect(screen.queryByText(/earlier/)).toBeNull();
    expect(screen.getByText('Service 0')).toBeTruthy();
  });

  test('a server that cannot page yet still says how many are earlier, with no button that would fail', async () => {
    mockCard.mockResolvedValue({ ...empty, history: { items: Array.from({ length: 6 }, (_, n) => entry(n)), more: 2 } });
    await show(list());
    await press(/^Dishwasher/);
    await fireEvent.press(await screen.findByText('Show the latest 6 entries'));
    expect(screen.getByText('And 2 earlier.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show earlier entries' })).toBeNull();
  });

  test('saving for the next one is asked about this exact item; an older server that does not offer it shows no button', async () => {
    const save = { label: 'How much should I save?', message: 'How much should I save to replace my Dishwasher?', operationId: 'CAPITAL_ITEM_FUNDING_GOAL', entityType: 'INVENTORY_ITEM', entityId: 'i1' };
    mockCard.mockResolvedValue({ ...empty, life: { text: 'About 9 years old.', past: false, share: 0.9 }, asks: { ...empty.asks, save } });
    const onAsk = await show(list());
    await press(/^Dishwasher/);
    await fireEvent.press(await screen.findByRole('button', { name: 'How much should I save?' }));
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith({ message: save.message, launchContext: expect.objectContaining({ operationId: save.operationId, entityType: 'INVENTORY_ITEM', entityId: 'i1' }) }));
    await screen.unmount();
    mockCard.mockResolvedValue({ ...empty, life: { text: 'About 9 years old.', past: false, share: 0.9 } });
    await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('About 9 years old.');
    expect(screen.queryByRole('button', { name: 'How much should I save?' })).toBeNull();
  });

  test('an entry whose documents could not be read says so', async () => {
    mockCard.mockResolvedValue({ ...empty, history: { items: [entry(0, { documents: null })], more: 0 } });
    await show(list());
    await press(/^Dishwasher/);
    await fireEvent.press(await screen.findByRole('button', { name: /^Service 0/ }));
    expect(screen.getByText('We couldn’t read its documents just now.')).toBeTruthy();
  });

  test('a part that could not be read says so, and is never shown as none', async () => {
    mockCard.mockResolvedValue({ ...empty, recalls: null, warranties: null, tasks: null, history: null, documents: null });
    await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('We couldn’t read recall notices just now.');
    expect(screen.getAllByText(/^We couldn’t read/)).toHaveLength(5);
    for (const none of ['No warranty recorded.', 'No open tasks are linked to it.', 'Nothing recorded yet.', 'No manual, receipt or photo yet.']) expect(screen.queryByText(none)).toBeNull();
  });

  test('its buttons ask here about this item; a row button for the same thing is not repeated, the others stay', async () => {
    mockCard.mockResolvedValue({ ...empty, asks: { ...empty.asks, edit: EDIT } });
    const onAsk = await show(list({ actions: [button('a', 'Edit item', EDIT.message), button('b', 'Delete item', 'Delete this inventory item.')] }));
    await press(/^Dishwasher/);
    await screen.findByRole('button', { name: 'Edit details' });
    expect(screen.queryByRole('button', { name: 'Edit item' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete item' })).toBeTruthy();
    await press('Edit details');
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith({ message: EDIT.message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'INVENTORY_ITEM_CORRECT', entityType: 'INVENTORY_ITEM', entityId: 'i1' } }));
  });

  test('facts the row lists are not said again beside the card; what the card leaves out is', async () => {
    mockCard.mockResolvedValue(empty);
    await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('Appliance · Kitchen');
    expect(screen.getAllByText('Not verified')).toHaveLength(1);
  });

  test('a failed read can be tried again; the row’s own buttons are there meanwhile', async () => {
    mockCard.mockRejectedValueOnce(new ApiError('x', 500)).mockResolvedValue(empty);
    await show(list({ actions: [button('b', 'Delete item', 'Delete this inventory item.'), button('m', 'Move item', 'Move it')] }));
    await press(/^Dishwasher/);
    await screen.findByText('We couldn’t load this item’s record.');
    expect(screen.getByRole('button', { name: 'Delete item' })).toBeTruthy();
    await press('Try again');
    await screen.findByText('No warranty recorded.');
  });

  test('a deleted item says it is gone; a server without the card leaves the sheet as it was', async () => {
    mockCard.mockRejectedValue(new ApiError('x', 404, 'ITEM_NOT_FOUND'));
    await show(list());
    await press(/^Dishwasher/);
    await screen.findByText('This item is no longer in your home record.');
    await screen.unmount();
    mockCard.mockRejectedValue(new ApiError('x', 404, 'NOT_FOUND'));
    await show(list({ actions: [button('b', 'Delete item', 'Delete this inventory item.'), button('m', 'Move item', 'Move it')] }));
    await press(/^Dishwasher/);
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(screen.getByRole('button', { name: 'Delete item' })).toBeTruthy();
    expect(screen.queryByText(/couldn’t|no longer/)).toBeNull();
    await screen.unmount();
    // The first version of the card sent only part of the tasks: it is not shown as if that were all of them.
    mockCard.mockResolvedValue({ ...empty, tasks: { ...empty.tasks, all: undefined } });
    await show(list());
    await press(/^Dishwasher/);
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(screen.queryByText('No open tasks are linked to it.')).toBeNull();
  });

  test('an item alone in its list keeps its one button, and still opens', async () => {
    mockCard.mockResolvedValue(empty);
    await show(list({ actions: [button('z', 'Analyze this item', 'Analyze it')] }));
    expect(screen.getByRole('button', { name: 'Analyze this item' })).toBeTruthy();
    await press(/^Dishwasher/);
    await screen.findByText('No warranty recorded.');
  });

  test('a list to choose from still chooses, and reads no card', async () => {
    const choose = [button('c', 'Choose', 'Use this one')];
    const block = list({ actions: choose });
    block.sections[0].items.push({ ...block.sections[0].items[0], id: 'i2', title: 'Oven' });
    const onAsk = await show(block);
    await press(/^Dishwasher/);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(mockCard).not.toHaveBeenCalled();
  });
});

test('an answer that is one item shows its card at once, with its details and Edit before the rest', async () => {
  mockCard.mockResolvedValue({ ...empty, facts: [{ label: 'Cost to replace', value: '$1,199' }], asks: { ...empty.asks, edit: EDIT } });
  const onAsk = await show({ ...list(), actions: [] });
  await screen.findByText('$1,199');
  const order = JSON.stringify(screen.toJSON());
  expect(order.indexOf('Edit details')).toBeLessThan(order.indexOf('No warranty recorded.'));
  await press('Edit details');
  expect(onAsk).toHaveBeenCalledWith({ message: EDIT.message, launchContext: expect.objectContaining({ operationId: EDIT.operationId, entityId: 'i1' }) });
});

test('an item in a room opens in the same sheet, with a way back to the room', async () => {
  mockRoom.mockResolvedValue({ room: { facts: [{ label: 'Floor', value: 'Second floor' }] }, stats: { itemCount: 1 }, itemsTruncated: false, items: [{ id: 'i1', name: 'Dishwasher', category: 'APPLIANCE', condition: 'GOOD' }] });
  mockCard.mockResolvedValue(empty);
  await show({ type: 'GROUPED_LIST', id: 'property-rooms', title: 'Rooms', actions: [], filters: [], presentation: { pattern: 'ROOM_MAP' }, sections: [{ id: 's', title: 'Rooms', count: 1, items: [{ id: 'r1', title: 'Kitchen', entityType: 'INVENTORY_ROOM', meta: ['1 item'] }] }] });
  await press(/^Kitchen/);
  await screen.findByText('About this room');
  expect(screen.getByText('Second floor')).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: /^Dishwasher/ }));
  await screen.findByText('No warranty recorded.');
  expect(mockCard).toHaveBeenCalledWith('home1', 'i1', expect.anything());
  await press('Back to Kitchen');
  await screen.findByRole('button', { name: /^Dishwasher/ });
  expect(screen.queryByText('No warranty recorded.')).toBeNull();
});

test('a task opens the appliance linked by its ID in the selected home', async () => {
  mockTaskItem.mockResolvedValue('dryer-2');
  mockCard.mockResolvedValue({ ...empty, id: 'dryer-2', name: 'Dryer' });
  await show({ type: 'GROUPED_LIST', id: 'maintenance-groups', title: 'Maintenance', actions: [], filters: [], sections: [
    { id: 'later', title: 'Later', count: 1, items: [{ id: 't1', title: 'Clean vent', entityType: 'MAINTENANCE_TASK', meta: [] }] },
  ] });
  await press(/^Clean vent/);
  await fireEvent.press(await screen.findByText('View linked item'));
  await screen.findByText('No warranty recorded.');
  expect(mockTaskItem).toHaveBeenCalledWith('home1', 't1', expect.anything());
  expect(mockCard).toHaveBeenCalledWith('home1', 'dryer-2', expect.anything());
});

const HOW_TO = { steps: [{ label: 'Clear visible debris', body: 'Remove leaves.' }, { label: 'Prioritize ladder safety', body: 'Avoid unsafe ladder work.' }], boundary: 'Work at height needs a professional.' };

test('a routine task opens to its written guidance, closed at first, with where to stop', async () => {
  mockTaskItem.mockResolvedValue(null);
  await show({ type: 'GROUPED_LIST', id: 'maintenance-groups', title: 'Maintenance', actions: [], filters: [], sections: [
    { id: 'later', title: 'Later', count: 2, items: [{ id: 't1', title: 'Clean gutters', entityType: 'MAINTENANCE_TASK', meta: [], howTo: HOW_TO }, { id: 't2', title: 'Re-caulk tub', entityType: 'MAINTENANCE_TASK', meta: [] }] },
  ] });
  expect(screen.queryByText('How to approach it')).toBeNull();
  await press(/^Clean gutters/);
  expect(screen.queryByText('Remove leaves.')).toBeNull();
  await press('How to approach it, 2 things to know');
  expect(screen.getByLabelText('1 of 2. Clear visible debris. Remove leaves.')).toBeTruthy();
  expect(screen.getByText(/Work at height needs a professional/)).toBeTruthy();
  expect(screen.getByText(/maker’s instructions come first/)).toBeTruthy();
});

test('a task without written guidance says nothing about it', async () => {
  mockTaskItem.mockResolvedValue(null);
  await show({ type: 'GROUPED_LIST', id: 'maintenance-groups', title: 'Maintenance', actions: [], filters: [], sections: [
    { id: 'later', title: 'Later', count: 1, items: [{ id: 't2', title: 'Re-caulk tub', entityType: 'MAINTENANCE_TASK', meta: [] }] },
  ] });
  await press(/^Re-caulk tub/);
  expect(screen.queryByText('How to approach it')).toBeNull();
});

test('an item card task carries the same guidance', async () => {
  mockCard.mockResolvedValue({ ...empty, tasks: { ...empty.tasks, later: 1, all: [{ ...openTask(1, 'LATER', 'Due Jun 1, 2027'), howTo: HOW_TO }] } });
  await show(list());
  await press(/^Dishwasher/);
  await fireEvent.press(await screen.findByRole('button', { name: /^Task 1/ }));
  await press('How to approach it, 2 things to know');
  expect(screen.getByText('Clear visible debris')).toBeTruthy();
});

test('manual suggestions are tentative and dismissing one keeps the record', async () => {
  mockCard.mockResolvedValue({ ...empty, facts: [{ label: 'Model', value: 'ABC123' }],
    documents: [{ kind: 'record', id: 'd1', title: 'ABC123_manual.pdf' }] });
  await show(list());
  await press(/^Dishwasher/);
  await screen.findByText(/File name mentions ABC123/);
  await press('Dismiss manual suggestion');
  expect(screen.queryByText(/File name mentions/)).toBeNull();
  expect(screen.getByRole('button', { name: 'ABC123_manual.pdf' })).toBeTruthy();
});

test('only a completed maintenance receipt in this home offers the timeline', async () => {
  const ask = jest.fn();
  const receipt = (status: string, home: string) => <UploadHomeContext.Provider value={home}>
    <BlockView executionId="e" propertyId="home1" pendingUnsupported={false} onAsk={ask}
      block={{ type: 'WORKFLOW_PROGRESS', id: 'maintenance-completed-t', status, title: 'Maintenance', description: 'Task', details: [], actions: [] }} />
  </UploadHomeContext.Provider>;
  const view = await render(receipt('PENDING', 'home1'));
  expect(screen.queryByText('View home history')).toBeNull();
  await view.rerender(receipt('COMPLETED', 'other'));
  expect(screen.queryByText('View home history')).toBeNull();
  await view.rerender(receipt('COMPLETED', 'home1'));
  await press('View home history');
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ sourceExecutionId: 'e', operationId: 'HOME_TIMELINE_EVENTS' }) }));
});

test('from a coverage review the cover comes first, with one way to add it', async () => {
  mockCard.mockResolvedValue({ ...empty, facts: [{ label: 'Brand', value: 'Bosch' }], asks: { ...empty.asks, warranty: ask('Add its warranty', 'Add a warranty.', 'WARRANTY_CREATE') } });
  await show(list({ actions: [{ ...button('edit-item-coverage', 'Add coverage', 'Update the coverage information for "Dishwasher".'), style: 'PRIMARY', operationId: 'COVERAGE_GAPS' }] }));
  await press(/^Dishwasher/);
  await screen.findByText('Bosch');
  const drawn = JSON.stringify(screen.toJSON());
  const at = ['Add coverage', 'No warranty recorded.', 'Bosch', 'No open tasks are linked to it.'].map(words => drawn.lastIndexOf(words));
  expect(at.every(n => n >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(screen.queryByRole('button', { name: 'Add its warranty' })).toBeNull();
});
