import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStore.delete(k); },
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

test('sign-out removes every entry and notice; old and excess entries are dropped', async () => {
  await leftBehind();
  mockApi.ask.operation.mockResolvedValue(status('ACCEPTED'));
  const { result } = await recover();
  await waitFor(() => expect(result.current.notices).toHaveLength(1));
  await act(async () => { await purgeAll(); });
  expect(result.current.notices).toEqual([]);
  expect(mockStore.size).toBe(0);

  await leftBehind({ operationId: 'old', createdAt: Date.now() - PENDING_TTL_MS - 1 });
  expect(await pendingOperations.list('u1', 'A')).toEqual([]);
  await Promise.all(Array.from({ length: MAX_PENDING + 2 }, (_, i) => pendingOperations.save(entry({ operationId: 'n' + i }))));
  const kept = await pendingOperations.list('u1', 'A');
  expect(kept).toHaveLength(MAX_PENDING);
  expect(kept[0].operationId).toBe('n2');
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
