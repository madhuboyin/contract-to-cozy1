import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { useOnline } from '../state/connection';
import { onReconnect } from '../state/resume';

let mockEmit: (state: { isConnected: boolean }) => void = () => undefined;
jest.mock('expo-network', () => ({
  addNetworkStateListener: (listener: typeof mockEmit) => { mockEmit = listener; return { remove: () => undefined }; }, getNetworkStateAsync: async () => ({ isConnected: true }),
}));
const mockRecheck = jest.fn();
let mockPhase = 'signedIn';
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ phase: mockPhase, recheck: mockRecheck }) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ConnectionProvider } = require('../state/ConnectionProvider');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ConnectionBanner } = require('../state/ConnectionBanner');

const Sending = () => <Text>{useOnline() ? 'sending on' : 'sending off'}</Text>;
const tree = () => <QueryClientProvider client={client}><ConnectionProvider><Sending /><ConnectionBanner /></ConnectionProvider></QueryClientProvider>;
let view: Awaited<ReturnType<typeof render>>;
let homes: () => Promise<void>;
const log: string[] = [];
const client = new QueryClient();
const offs: Array<() => void> = [];
beforeEach(async () => {
  jest.useFakeTimers();
  log.length = 0;
  mockRecheck.mockReset();
  mockPhase = 'signedIn';
  homes = async () => { await null; log.push('homes'); };
  offs.push(onReconnect('operations', () => { log.push('operations'); }), onReconnect('homes', () => homes()));
  jest.spyOn(client, 'invalidateQueries').mockImplementation(async () => { log.push(onlineManager.isOnline() ? 'data' : 'data while paused'); });
  view = await render(tree());
});
afterEach(() => { offs.splice(0).forEach(off => off()); jest.useRealTimers(); });
const go = (isConnected: boolean) => act(async () => { mockEmit({ isConnected }); await jest.advanceTimersByTimeAsync(0); });

test('reads pause offline and resume last: session, homes, operations, data', async () => {
  mockRecheck.mockImplementation(async () => { log.push('session'); return 'ok'; });
  await go(false);
  expect(onlineManager.isOnline()).toBe(false);
  await go(true);
  expect(log).toEqual(['session', 'homes', 'operations', 'data']);
});

test('an unanswered session check is repeated, and nothing is fetched until it succeeds', async () => {
  mockRecheck.mockResolvedValueOnce('retry').mockResolvedValueOnce('ok');
  await go(false);
  await go(true);
  expect(log).toEqual([]);
  expect(onlineManager.isOnline()).toBe(false);
  await act(async () => { await jest.advanceTimersByTimeAsync(3_000); });
  expect(log).toEqual(['homes', 'operations', 'data']);
});

test('losing the connection again, or the session, stops the rest', async () => {
  let answer!: (r: string) => void;
  mockRecheck.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  await go(false); await go(true); await go(false);
  await act(async () => { answer('ok'); });
  expect(log).toEqual([]);
  expect(onlineManager.isOnline()).toBe(false);
  // A late "not signed in" from the earlier connection does not resume reads either.
  mockRecheck.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  await go(true); await go(false);
  await act(async () => { answer('none'); });
  expect(onlineManager.isOnline()).toBe(false);
  mockRecheck.mockResolvedValueOnce('none');
  await go(true);
  expect(log).toEqual([]);
  // The next sign-in must not find reads still paused.
  expect(onlineManager.isOnline()).toBe(true);
});

test('sending stays off while the session and homes are being checked, not just while offline', async () => {
  let session!: (r: string) => void; let list!: () => void;
  mockRecheck.mockReturnValueOnce(new Promise(r => { session = r; }));
  homes = () => new Promise(r => { list = r; });
  expect(screen.getByText('sending on')).toBeTruthy();
  await go(false);
  expect(screen.getByText(/You’re offline/)).toBeTruthy();
  await go(true);
  expect(screen.getByText('sending off')).toBeTruthy();
  expect(screen.getByText(/Reconnecting/)).toBeTruthy();
  await act(async () => { session('ok'); });
  expect(screen.getByText('sending off')).toBeTruthy();
  await act(async () => { list(); });
  expect(screen.getByText('sending on')).toBeTruthy();
  expect(screen.queryByText(/Reconnecting/)).toBeNull();
});

test('homes that can’t be confirmed keep sending off, however often it fails, until a retry succeeds', async () => {
  mockRecheck.mockResolvedValue('ok');
  homes = async () => { throw new Error('down'); };
  await go(false); await go(true);
  await act(async () => { await jest.advanceTimersByTimeAsync(200_000); });
  expect(mockRecheck.mock.calls.length).toBeGreaterThan(5);
  expect(log).toEqual([]);
  expect(onlineManager.isOnline()).toBe(false);
  expect(screen.getByText('sending off')).toBeTruthy();
  homes = async () => { log.push('homes'); };
  await fireEvent.press(screen.getByRole('button', { name: 'Try now' }));
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  expect(log).toEqual(['homes', 'operations', 'data']);
  expect(screen.getByText('sending on')).toBeTruthy();
});

test('signing out while it can’t be confirmed does not hold back the next sign-in', async () => {
  mockRecheck.mockResolvedValue('retry');
  await go(false); await go(true);
  expect(screen.getByText('sending off')).toBeTruthy();
  mockPhase = 'signedOut';
  await view.rerender(tree());
  expect(screen.getByText('sending on')).toBeTruthy();
  const calls = mockRecheck.mock.calls.length;
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
  expect(mockRecheck.mock.calls.length).toBe(calls);
});
