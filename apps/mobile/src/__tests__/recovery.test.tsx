import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';

const mockStore = new Map<string, string>();
const mockBroken = { read: false, write: false };
let mockDelete: Promise<void> | null = null;
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => { if (mockBroken.read) throw new Error('locked'); return mockStore.get(k) ?? null; },
  setItemAsync: async (k: string, v: string) => { if (mockBroken.write) throw new Error('full'); mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { if (mockDelete) await mockDelete; mockStore.delete(k); },
}));
const mockApi = { ask: { operation: jest.fn(), act: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { ApiError } = require('../api/errors');
const { MAX_PENDING, PENDING_TTL_MS, pendingOperations } = require('../state/pendingOperations');
const { purgeAll } = require('../state/purge');
const { useRecoveryNotices } = require('../state/useRecoveryNotices');
const { RecoveryNotices } = require('../ask/RecoveryNotices');
/* eslint-enable @typescript-eslint/no-require-imports */

const entry = (over: Record<string, unknown> = {}) => ({
  operationId: 'op-1', kind: 'action', accountId: 'u1', propertyId: 'A', resourceId: 'e1', sessionId: 's1', operation: 'confirm',
  expectedRevision: 'r', createdAt: Date.now(), ...over,
});
/** Saved by an earlier run of the app: on the device, but no screen is settling it. */
const leftBehind = async (over: Record<string, unknown> = {}) => {
  const e = entry(over);
  await pendingOperations.save(e);
  pendingOperations.release(e.operationId);
};
const status = (state: string, resourceId: string | null = 'e1') => ({ operationId: 'op-1', state, httpStatus: 200, target: 'execution', resourceId, revision: null });
const recover = () => renderHook(({ user, home }: { user: string; home: string }) => useRecoveryNotices(user, home), { initialProps: { user: 'u1', home: 'A' } });

beforeEach(async () => {
  await pendingOperations.clear();
  mockStore.clear();
  Object.assign(mockBroken, { read: false, write: false });
  mockApi.ask.operation.mockReset();
  mockApi.ask.act.mockReset();
});

test('an action left behind by a closed app is looked up at launch and reported, never sent again', async () => {
  await leftBehind();
  mockApi.ask.operation.mockResolvedValue(status('ACCEPTED'));
  const { result } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  expect(mockApi.ask.operation).toHaveBeenCalledWith('op-1');
  expect(result.current.notices[0]).toMatchObject({ tone: 'done', open: { kind: 'conversation', sessionId: 's1' } });
  expect(mockApi.ask.act).not.toHaveBeenCalled();
  // Kept until the person has dealt with it.
  expect(await pendingOperations.list('u1', 'A')).toHaveLength(1);
  await act(async () => { await result.current.dismiss('op-1'); });
  expect(result.current.notices).toEqual([]);
  expect(await pendingOperations.list('u1', 'A')).toEqual([]);
});

test('no record of it, or an unknown outcome, is reported as unconfirmed; a refusal as not done', async () => {
  await leftBehind();
  await leftBehind({ operationId: 'op-2', kind: 'step', resourceId: 'r1', sessionId: undefined });
  await leftBehind({ operationId: 'op-3', kind: 'upload', resourceId: null, sessionId: undefined });
  mockApi.ask.operation.mockImplementation(async (id: string) => {
    if (id === 'op-1') throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND');
    return status(id === 'op-2' ? 'UNKNOWN' : 'REJECTED');
  });
  const { result } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(3));
  expect(result.current.notices.map((n: { tone: string }) => n.tone)).toEqual(['unresolved', 'unresolved', 'failed']);
  expect(result.current.notices[1].open).toEqual({ kind: 'file', recordId: 'r1' });
});

test('one still running or unreachable says nothing and is looked up again', async () => {
  jest.useFakeTimers();
  try {
    await leftBehind();
    mockApi.ask.operation.mockRejectedValueOnce(new ApiError('Network', 'NETWORK')).mockResolvedValueOnce(status('PENDING')).mockResolvedValueOnce(status('ACCEPTED'));
    const { result } = await recover();
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(result.current.notices).toEqual([]);
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(result.current.notices).toEqual([]);
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(result.current.notices).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});

test('only this account and home are looked up, and an operation a screen is still settling is left to it', async () => {
  await leftBehind({ operationId: 'other-user', accountId: 'u2' });
  await leftBehind({ operationId: 'other-home', propertyId: 'B' });
  await pendingOperations.save(entry({ operationId: 'on-screen' }));
  mockApi.ask.operation.mockResolvedValue(status('ACCEPTED'));
  const { result } = await recover();
  await act(async () => { await pendingOperations.list('u1', 'A'); });
  expect(mockApi.ask.operation).not.toHaveBeenCalled();
  // The screen lets go of it: reconciliation picks it up straight away.
  await act(async () => { pendingOperations.release('on-screen'); });
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  expect(mockApi.ask.operation.mock.calls).toEqual([['on-screen']]);
});

test('sign-out removes every entry and notice; old entries are dropped, unsettled ones never', async () => {
  await leftBehind();
  mockApi.ask.operation.mockResolvedValue(status('ACCEPTED'));
  const { result } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  await act(async () => { await purgeAll(); });
  expect(result.current.notices).toEqual([]);
  expect(mockStore.size).toBe(0);

  await leftBehind({ operationId: 'old', createdAt: Date.now() - PENDING_TTL_MS - 1 });
  expect(await pendingOperations.list('u1', 'A')).toEqual([]);
  await Promise.all(Array.from({ length: MAX_PENDING + 2 }, (_, i) => pendingOperations.save(entry({ operationId: 'n' + i, resourceId: 'x' + i }))));
  // Full: a new one is refused rather than an unsettled one forgotten; a settled one makes room.
  const kept = async () => (await pendingOperations.list('u1', 'A')).map((e: { operationId: string }) => e.operationId);
  expect(await kept()).toEqual(Array.from({ length: MAX_PENDING }, (_, i) => 'n' + i));
  await pendingOperations.settle('n3');
  expect(await pendingOperations.save(entry({ operationId: 'new', resourceId: 'new' }))).toBe('saved');
  expect(await kept()).toHaveLength(MAX_PENDING);
  expect(await kept()).not.toContain('n3');
});

test('the notice opens where it stands, or is dismissed', async () => {
  const onOpen = jest.fn();
  const onDismiss = jest.fn();
  await render(<RecoveryNotices onOpen={onOpen} onDismiss={onDismiss}
    notices={[{ operationId: 'op-1', tone: 'unresolved', message: 'We couldn’t confirm it.', open: { kind: 'conversation', sessionId: 's1' } }]} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the conversation' }));
  expect(onOpen).toHaveBeenCalledWith({ kind: 'conversation', sessionId: 's1' }, 'op-1');
  await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
  expect(onDismiss).toHaveBeenCalledWith('op-1');
});

test('a store that cannot be read is not taken for an empty one, so earlier entries survive', async () => {
  await leftBehind();
  mockBroken.read = true;
  expect(await pendingOperations.save(entry({ operationId: 'op-2', resourceId: 'e2' }))).toBe('failed');
  expect(await pendingOperations.list('u1', 'A')).toBeNull();
  mockBroken.read = false;
  mockBroken.write = true;
  expect(await pendingOperations.save(entry({ operationId: 'op-2', resourceId: 'e2' }))).toBe('failed');
  mockBroken.write = false;
  expect(await pendingOperations.save(entry({ operationId: 'op-3', resourceId: 'e3' }))).toBe('saved');
  expect((await pendingOperations.list('u1', 'A')).map((e: { operationId: string }) => e.operationId)).toEqual(['op-1', 'op-3']);
});

test('an unsettled operation holds its answer from launch, before any lookup returns, until its outcome is known', async () => {
  await leftBehind();
  let reply!: (value: unknown) => void;
  mockApi.ask.operation.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  const { result } = await recover();
  await waitFor(() => expect([...result.current.held]).toEqual(['action:e1']));
  const next = () => pendingOperations.save(entry({ operationId: 'again' }));
  mockApi.ask.operation.mockResolvedValue(status('PENDING'));
  await act(async () => { reply(status('PENDING')); });
  await act(async () => { expect(await next()).toBe('outstanding'); });
  // Another account, home or answer is not affected.
  expect(await pendingOperations.save(entry({ operationId: 'x1', resourceId: 'e2' }))).toBe('saved');
  expect(await pendingOperations.save(entry({ operationId: 'x2', propertyId: 'B' }))).toBe('saved');
  expect([...result.current.held]).toEqual(['action:e1']);
  // Being refused looked it up again; now it is known, so the answer is free even before the notice is dismissed.
  mockApi.ask.operation.mockResolvedValue(status('ACCEPTED'));
  await act(async () => { await next(); });
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  expect([...result.current.held]).toEqual([]);
  await act(async () => { expect(await next()).toBe('saved'); });
});

test('an unconfirmed operation keeps holding until the person has dealt with its notice', async () => {
  await leftBehind();
  mockApi.ask.operation.mockRejectedValue(new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'));
  const { result } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  expect([...result.current.held]).toEqual(['action:e1']);
  await act(async () => { await result.current.dismiss('op-1'); });
  expect([...result.current.held]).toEqual([]);
  expect(await pendingOperations.save(entry({ operationId: 'again' }))).toBe('saved');
});

test.each([['malformed JSON', '["op-1"'], ['an object', '{"op-1":true}'], ['a list of something else', '["op-1",7]'], ['empty text', '']])(
  'an index holding %s is a storage failure, never an empty list, until sign-out clears it', async (_name, broken) => {
    await leftBehind();
    const index = mockStore.get('ctc.pendingOps')!;
    mockStore.set('ctc.pendingOps', broken);
    expect(await pendingOperations.save(entry({ operationId: 'op-2' }))).toBe('failed');
    expect(await pendingOperations.list('u1', 'A')).toBeNull();
    expect(mockStore.get('ctc.pendingOps')).toBe(broken);
    // The earlier operation is still there, and still blocks a second one, once the index is usable again.
    mockStore.set('ctc.pendingOps', index);
    expect(await pendingOperations.save(entry({ operationId: 'op-2' }))).toBe('outstanding');
    mockStore.set('ctc.pendingOps', broken);
    await pendingOperations.clear();
    expect(await pendingOperations.save(entry({ operationId: 'op-3' }))).toBe('saved');
  });

test('a dismissal that finishes after a home switch leaves the new home’s notices and holds alone', async () => {
  await leftBehind();
  await leftBehind({ operationId: 'op-A2', resourceId: 'a2' });
  await leftBehind({ operationId: 'op-B', propertyId: 'B', resourceId: 'b1' });
  mockApi.ask.operation.mockImplementation(async (id: string) => ({ ...status('UNKNOWN'), operationId: id }));
  const { result, rerender } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(2));
  let removed!: () => void;
  mockDelete = new Promise(resolve => { removed = resolve; });
  let dismissing!: Promise<void>;
  await act(async () => { dismissing = result.current.dismiss('op-1'); });
  await rerender({ user: 'u1', home: 'B' });
  await act(async () => { mockDelete = null; removed(); await dismissing; });
  await waitFor(() => expect(result.current.notices.map((n: { operationId: string }) => n.operationId)).toEqual(['op-B']));
  expect([...result.current.held]).toEqual(['action:b1']);
  expect((await pendingOperations.list('u1', 'A')).map((e: { operationId: string }) => e.operationId)).toEqual(['op-A2']);
});

test('a dismissal first called after a home switch does not cancel the new home’s lookup', async () => {
  await leftBehind();
  await leftBehind({ operationId: 'op-B', propertyId: 'B', resourceId: 'b1' });
  let reply!: (value: unknown) => void;
  mockApi.ask.operation.mockImplementation((id: string) => (id === 'op-B'
    ? new Promise(resolve => { reply = resolve; }) : Promise.resolve(status('UNKNOWN'))));
  const { result, rerender } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  const dismissOnA = result.current.dismiss;
  await rerender({ user: 'u1', home: 'B' });
  await waitFor(() => expect(reply).toBeDefined());
  await act(async () => { await dismissOnA('op-1'); });
  await act(async () => { reply({ ...status('UNKNOWN'), operationId: 'op-B' }); });
  expect(result.current.notices.map((n: { operationId: string }) => n.operationId)).toEqual(['op-B']);
  expect(await pendingOperations.list('u1', 'A')).toEqual([]);
});
