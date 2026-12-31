import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { AskRequest } from '../ask/decode';

let mockId = 0;
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: {} }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
const mockApi = { ask: { createExecution: jest.fn(), revision: jest.fn(), act: jest.fn(), operation: jest.fn(), execution: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { useConversation } = require('../ask/useConversation');
const { quickKind, useQuickAction, QuickMarks, SNOOZE_TASK_MESSAGE } = require('../ask/quickAction');
const { QuickToast } = require('../ask/QuickToast');
const { BlockView } = require('../ask/blocks/Blocks');
/* eslint-enable @typescript-eslint/no-require-imports */

const launched = (operationId: string, entityType: string, message: string): AskRequest => ({ message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'list', operationId, entityType, entityId: 'task-1' } } as AskRequest);
const done = launched('MAINTENANCE_TASK_COMPLETE', 'MAINTENANCE_TASK', 'Complete this maintenance task.');
const snoozeWork = launched('HOME_WORK_ITEM_COMMAND', 'OPERATIONAL_WORK_ITEM', 'Snooze this work item.');

const execution = (over: object) => ({ executionId: 'e1', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [], ...over });
const review = (over: object = {}) => execution({ status: 'NEEDS_CONFIRMATION', confirmation: { confirmationId: 'maintenance-complete-task-1-1', version: 3, title: 'Complete it?', description: 'd', fields: [], confirmLabel: 'Mark complete', consentText: 'ok', expiresAt: '2090-01-01T00:00:00.000Z', ...over } });
const receipt = execution({ status: 'COMPLETED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: 'r', title: 'Completed', status: 'COMPLETED', description: 'Saved.', actions: [], details: [{ label: 'Next due', value: 'March 3, 2027' }] }] });

beforeEach(() => {
  mockStore.clear();
  for (const fn of Object.values(mockApi.ask)) fn.mockReset();
  mockApi.ask.revision.mockResolvedValue('f'.repeat(64));
});

test('only a declared Done or Snooze for one known record is quick; typed words never are', () => {
  expect(quickKind(done)).toBe('done');
  expect(quickKind(snoozeWork)).toBe('snooze');
  expect(quickKind(launched('MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK', SNOOZE_TASK_MESSAGE))).toBe('snooze');
  expect(quickKind({ message: 'Complete this maintenance task.' })).toBeNull();
  expect(quickKind(launched('MAINTENANCE_TASK_COMPLETE', 'MAINTENANCE_TASK', 'Complete this task, it cost $40'))).toBeNull();
  expect(quickKind(launched('MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK', 'Change this task'))).toBeNull();
});

describe('holding', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const hold = async (result: object = { kind: 'saved', detail: 'Next due March 3, 2027' }) => {
    const run = jest.fn(async () => result);
    return { run, hook: await renderHook(() => useQuickAction(run)) };
  };

  test('Undo within the wait sends nothing and clears the row', async () => {
    const { run, hook } = await hold();
    await act(async () => { hook.result.current.start(done); });
    expect(hook.result.current.marks).toEqual({ 'list:task-1': 'done' });
    await act(async () => { hook.result.current.undo(); });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(run).not.toHaveBeenCalled();
    expect(hook.result.current.marks).toEqual({});
    expect(hook.result.current.state).toBeNull();
  });

  test('left alone it is sent once, keeps the row marked, and goes away', async () => {
    const { run, hook } = await hold();
    await act(async () => { hook.result.current.start(done); });
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(hook.result.current.state).toMatchObject({ phase: 'saved', detail: 'Next due March 3, 2027' });
    await act(async () => { jest.advanceTimersByTime(4000); });
    expect(hook.result.current.state).toBeNull();
    expect(hook.result.current.marks).toEqual({ 'list:task-1': 'done' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('one that was not saved is never left marked', async () => {
    for (const kind of ['shown', 'lost']) {
      const { hook } = await hold({ kind });
      await act(async () => { hook.result.current.start(done); });
      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(hook.result.current.marks).toEqual({});
      expect(hook.result.current.state?.phase ?? null).toBe(kind === 'lost' ? 'lost' : null);
      await hook.unmount();
    }
  });

  test('another tap, or leaving the screen, sends the one that was waiting', async () => {
    const { run, hook } = await hold();
    await act(async () => { hook.result.current.start(done); });
    await act(async () => { hook.result.current.start(snoozeWork); });
    expect(run.mock.calls).toEqual([['done', done]]);
    await hook.unmount();
    expect(run.mock.calls).toEqual([['done', done], ['snooze', snoozeWork]]);
  });
});

describe('sending', () => {
  const run = async (kind: string, request: AskRequest) => {
    const { result } = await renderHook(() => useConversation('A', 'user-1'));
    let outcome: unknown;
    await act(async () => { outcome = await result.current.runQuick(kind, request); });
    return { outcome, turns: result.current.turns };
  };

  test('Done asks, confirms the version it was shown, and leaves nothing in the conversation', async () => {
    mockApi.ask.createExecution.mockResolvedValue({ status: 201, data: review() });
    mockApi.ask.execution.mockResolvedValue(review());
    mockApi.ask.act.mockResolvedValue({ status: 200, data: receipt });
    const { outcome, turns } = await run('done', done);
    expect(outcome).toEqual({ kind: 'saved', detail: 'Next due March 3, 2027' });
    expect(turns).toEqual([]);
    expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockApi.ask.act.mock.calls[0])).toMatch(/"confirmationVersion":3/);
  });

  test('a review of another task, one with other words, or an expired one is shown, never confirmed', async () => {
    for (const over of [{ confirmationId: 'maintenance-complete-other-1' }, { confirmLabel: 'Delete it' }, { expiresAt: '2020-01-01T00:00:00.000Z' }]) {
      mockApi.ask.createExecution.mockResolvedValue({ status: 201, data: review(over) });
      mockApi.ask.execution.mockResolvedValue(review(over));
      const { outcome, turns } = await run('done', done);
      expect(outcome).toEqual({ kind: 'shown' });
      expect(turns).toHaveLength(1);
    }
    expect(mockApi.ask.act).not.toHaveBeenCalled();
  });

  test('a refusal is shown as the answer', async () => {
    const refused = execution({ status: 'BLOCKED', blocks: [{ type: 'BOUNDARY', id: 'b', title: 'You can view this home', body: 'Ask an owner.', severity: 'INFO', suggestions: [] }] });
    mockApi.ask.createExecution.mockResolvedValue({ status: 201, data: refused });
    mockApi.ask.execution.mockResolvedValue(refused);
    const { outcome, turns } = await run('done', done);
    expect(outcome).toEqual({ kind: 'shown' });
    expect(turns[0].answer.status).toBe('BLOCKED');
  });

  test('a confirmation that fails is not reported as saved', async () => {
    mockApi.ask.createExecution.mockResolvedValue({ status: 201, data: review() });
    mockApi.ask.execution.mockResolvedValue(review());
    mockApi.ask.act.mockRejectedValue(new Error('down'));
    const { outcome, turns } = await run('done', done);
    expect(outcome).toEqual({ kind: 'shown' });
    expect(turns).toHaveLength(1);
    expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
  });
});

test('the message says what happened, with Undo only while it can be undone', async () => {
  const onUndo = jest.fn();
  const props = { onUndo, onChoose: jest.fn() };
  const { rerender } = await render(<QuickToast {...props} state={{ key: 'k', kind: 'done', phase: 'waiting', request: done }} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  expect(onUndo).toHaveBeenCalled();
  await rerender(<QuickToast {...props} state={{ key: 'k', kind: 'done', phase: 'saved', detail: 'Next due March 3, 2027', request: done }} />);
  screen.getByText('Done · Next due March 3, 2027');
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  await rerender(<QuickToast {...props} state={{ key: 'k', kind: 'snooze', phase: 'waiting', request: snoozeWork }} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Other' }));
  expect(props.onChoose).toHaveBeenCalled();
});

const block = { onAsk: jest.fn(), executionId: 'list', pendingUnsupported: false };
const list = { type: 'GROUPED_LIST', id: 'l', title: 'Tasks', filters: [], actions: [], sections: [{ id: 's', title: 'Due', count: 1, items: [{ id: 'task-1', title: 'Clean the gutters', meta: [], entityType: 'MAINTENANCE_TASK', actions: [
  { id: 'complete', label: 'Mark done', message: 'Complete this maintenance task.', operationId: 'MAINTENANCE_TASK_COMPLETE', interactionType: 'MUTATE_RECORD', style: 'PRIMARY' }] }] }] };

test('a task already dealt with says so where it was', async () => {
  await render(<QuickMarks.Provider value={{ 'list:task-1': 'done' }}><BlockView block={list} {...block} /></QuickMarks.Provider>);
  expect(screen.getByLabelText('Clean the gutters, Done')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Clean the gutters/ })).toBeNull();
});

test('danger leads with calling 911; an ordinary boundary offers no call', async () => {
  const boundary = { type: 'BOUNDARY', id: 'incident-continuation-boundary', title: 'If anyone is in danger', body: 'Leave the area and call 911 first.', severity: 'CRITICAL', suggestions: [], actions: [] };
  const { rerender } = await render(<BlockView block={boundary} {...block} />);
  expect(screen.getByRole('button', { name: 'Call 911' })).toBeTruthy();
  await rerender(<BlockView block={{ ...boundary, id: 'b2', body: 'This is an estimate.' }} {...block} />);
  expect(screen.queryByRole('button', { name: 'Call 911' })).toBeNull();
});

test('a saved answer that cannot be drawn can be asked again, unless the server says not to', async () => {
  const onRetry = jest.fn();
  const fallback = (body = 'This saved response isn’t compatible.') => ({ type: 'SUMMARY', id: 'ask-schema-fallback', title: 'This saved response can’t be displayed', body, tone: 'CAUTION', chips: [], actions: [] });
  const { rerender } = await render(<BlockView block={fallback()} {...block} retryable onRetry={onRetry} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(onRetry).toHaveBeenCalled();
  await rerender(<BlockView block={fallback('Trying again would repeat a change you made.')} {...block} onRetry={onRetry} />);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});
