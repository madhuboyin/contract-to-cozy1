import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { onReconnect } from '../state/resume';

let mockEmit: (state: { isConnected: boolean }) => void = () => undefined;
jest.mock('expo-network', () => ({
  addNetworkStateListener: (listener: typeof mockEmit) => { mockEmit = listener; return { remove: () => undefined }; }, getNetworkStateAsync: async () => ({ isConnected: true }),
}));
const mockRecheck = jest.fn();
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ recheck: mockRecheck }) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ConnectionProvider } = require('../state/ConnectionProvider');

const log: string[] = [];
const client = new QueryClient();
const offs: Array<() => void> = [];
beforeEach(async () => {
  jest.useFakeTimers();
  log.length = 0;
  mockRecheck.mockReset();
  offs.push(onReconnect('operations', () => { log.push('operations'); }), onReconnect('homes', async () => { await null; log.push('homes'); }));
  jest.spyOn(client, 'invalidateQueries').mockImplementation(async () => { log.push(onlineManager.isOnline() ? 'data' : 'data while paused'); });
  await render(<QueryClientProvider client={client}><ConnectionProvider><Text>x</Text></ConnectionProvider></QueryClientProvider>);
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
