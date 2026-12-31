import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';

let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: {} }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
const mockApi = { ask: { session: jest.fn(), attachments: jest.fn(async () => ({ attachments: [] })), createExecution: jest.fn(), operation: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { useConversation } = require('../ask/useConversation');
const { Thread } = require('../ask/Thread');
/* eslint-enable @typescript-eslint/no-require-imports */

const chips = (status: string, category: string) => [
  ['status-all', 'All items', 'Now show all'], ['status-incomplete', 'Missing details', 'Only missing'],
  ['category-all', 'All categories', 'All categories'], ['category-hvac', 'HVAC', 'Only HVAC'],
].map(([id, label, message]) => ({ id, label, message, active: id === status || id === category }));
const answer = (executionId: string, question: string, titles: string[], filters: object[] = chips('status-all', 'category-all'), id = 'inventory-results') => ({
  executionId, sessionId: 's', status: 'ANSWERED', question,
  blocks: [{ type: 'SUMMARY', id: 'sum', title: `${titles.length} items`, body: '', tone: 'DEFAULT', actions: [] },
    { type: 'GROUPED_LIST', id, title: 'Inventory', actions: [], filters, sections: [{ id: 'items', title: 'Items', count: titles.length, items: titles.map(t => ({ id: t, title: t, meta: [], description: null })) }] }],
});
const HVAC = { message: 'Only HVAC', launchContext: { surface: 'MOBILE_ASK' as const, sourceExecutionId: 'e1' } };
const start = async () => {
  mockApi.ask.createExecution.mockReset().mockResolvedValueOnce({ status: 201, data: answer('e1', 'My inventory', ['Furnace', 'Oven']) });
  const hook = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await hook.result.current.send('My inventory'); });
  return hook.result;
};
const titlesOf = (turn: { answer: { blocks: Array<{ sections?: Array<{ items: Array<{ title: string }> }> }> } }) => turn.answer.blocks[1].sections![0].items.map(i => i.title);

test('a filter replaces the answer it is on: one turn, the same question and the same place', async () => {
  const result = await start();
  const { id } = result.current.turns[0];
  let resolve!: (value: unknown) => void;
  mockApi.ask.createExecution.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  let refining!: Promise<void>;
  await act(async () => { refining = result.current.refine(id, HVAC); });
  expect(result.current.turns[0]).toMatchObject({ state: 'answer', refining: 'Only HVAC' });
  // A second filter waits for the first: it would otherwise be applied to the list before it.
  await act(async () => { await result.current.refine(id, { message: 'Only missing' }); });
  expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(2);
  await act(async () => { resolve({ status: 201, data: answer('e2', 'Only HVAC', ['Furnace'], chips('status-all', 'category-hvac')) }); await refining; });
  expect(result.current.turns).toHaveLength(1);
  expect(result.current.turns[0]).toMatchObject({ id, question: 'My inventory', answer: { executionId: 'e2' } });
  expect(result.current.turns[0].refining).toBeUndefined();
  expect(titlesOf(result.current.turns[0])).toEqual(['Furnace']);
});

test('a filter that could not be applied leaves the list as it was and says so', async () => {
  const result = await start();
  mockApi.ask.createExecution.mockRejectedValueOnce(new Error('down'));
  await act(async () => { await result.current.refine(result.current.turns[0].id, HVAC); });
  expect(result.current.turns).toHaveLength(1);
  expect(result.current.turns[0]).toMatchObject({ refineFailed: true });
  expect(titlesOf(result.current.turns[0])).toEqual(['Furnace', 'Oven']);
});

test('an answer that is not the same list is shown on its own', async () => {
  const result = await start();
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: answer('e2', 'Only HVAC', ['Furnace'], [], 'something-else') });
  await act(async () => { await result.current.refine(result.current.turns[0].id, HVAC); });
  expect(result.current.turns.map((t: { question: string }) => t.question)).toEqual(['My inventory', 'Only HVAC']);
  expect(titlesOf(result.current.turns[0])).toEqual(['Furnace', 'Oven']);
});

test('a conversation read back shows each filter in the answer it was chosen on, and other questions as they were', async () => {
  const hook = await renderHook(() => useConversation('A', 'user-1'));
  mockApi.ask.session.mockResolvedValueOnce({ executions: [
    answer('e1', 'My inventory', ['Furnace', 'Oven']), answer('e2', 'Only HVAC', ['Furnace'], chips('status-all', 'category-hvac')),
    answer('e3', 'What about my oven?', ['Oven'], []), answer('e4', 'Only missing', [], chips('status-incomplete', 'category-hvac')),
  ] });
  await act(async () => { await hook.result.current.openSession('s'); });
  expect(hook.result.current.turns.map((t: { question: string; answer: { executionId: string } }) => [t.question, t.answer.executionId])).toEqual([['My inventory', 'e4'], ['What about my oven?', 'e3']]);
});

test('the chosen filter lights up at once beside the ones it combines with, and the rest wait', async () => {
  const result = await start();
  const onRefine = jest.fn();
  const show = (turn: object) => <Thread turns={[{ ...result.current.turns[0], ...turn }]} onAsk={jest.fn()} onRefine={onRefine} onCheckAgain={jest.fn()} onRetry={jest.fn()} />;
  const view = await render(show({}));
  // The second way to narrow is one button; its choices are in a sheet.
  expect(screen.queryByRole('radio', { name: 'HVAC' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'All categories' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'HVAC' }));
  await act(async () => { await new Promise(done => setTimeout(done, 600)); });
  expect(onRefine).toHaveBeenCalledWith(result.current.turns[0].id, HVAC);
  await view.rerender(show({ refining: 'Only HVAC' }));
  const state = (name: string) => screen.getByRole('button', { name }).props.accessibilityState;
  expect(state('HVAC').selected).toBe(true);
  expect(state('All items').selected).toBe(true);
  expect(screen.queryByRole('button', { name: 'All categories' })).toBeNull();
  expect(state('Missing details').disabled).toBe(true);
  await view.rerender(show({ refineFailed: true }));
  expect(screen.getByText(/couldn’t be updated/)).toBeTruthy();
  expect(state('All categories').selected).toBe(false);
});

test('a filter keeps the count its list came with', async () => {
  const counted = [['status-all', 'All open', 14], ['status-overdue', 'Overdue', 3]].map(([id, label, count]) => ({ id, label, count, message: label, active: id === 'status-overdue' }));
  mockApi.ask.createExecution.mockReset().mockResolvedValueOnce({ status: 201, data: answer('e1', 'My tasks', ['Clean gutters', 'Test alarms'], counted, 'maintenance-results') });
  const hook = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await hook.result.current.send('My tasks'); });
  await render(<Thread turns={hook.result.current.turns} onAsk={jest.fn()} onRefine={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'All open, 14' })).toBeTruthy();
});
